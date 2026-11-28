#include "BeatAnalyzer.hpp"

#include <algorithm>
#include <cmath>
#include <numeric>
#include <vector>

#define DR_MP3_IMPLEMENTATION
#include "../third_party/dr_mp3.h"

namespace wavegen {
namespace {
    constexpr std::size_t kWindow = 1024;   // analysis window in samples
    constexpr std::size_t kHop = 256;       // hop between envelope frames (~5.8ms @ 44.1kHz)
    constexpr float kMinOnsetDistance = 0.16f; // seconds between two onsets
    constexpr float kMinBpm = 60.f;
    constexpr float kMaxBpm = 200.f;

    struct Envelope {
        std::vector<float> values; // log-compressed, smoothed energy per frame
        double framesPerSecond = 0.0;
    };

    Envelope buildEnvelope(float const* mono, std::size_t frameCount, unsigned sampleRate) {
        Envelope env;
        env.framesPerSecond = static_cast<double>(sampleRate) / static_cast<double>(kHop);
        if (frameCount < kWindow) return env;

        std::vector<float> raw;
        raw.reserve(frameCount / kHop + 1);
        for (std::size_t start = 0; start + kWindow <= frameCount; start += kHop) {
            float energy = 0.f;
            float const* samples = mono + start;
            for (std::size_t i = 0; i < kWindow; i++) {
                energy += samples[i] * samples[i];
            }
            // log compression makes quiet onsets visible next to loud ones
            raw.push_back(std::log(1.f + 100.f * (energy / static_cast<float>(kWindow))));
        }

        // light 3-frame moving average to tame sample noise
        env.values.resize(raw.size());
        for (std::size_t i = 0; i < raw.size(); i++) {
            float sum = 0.f;
            int count = 0;
            for (std::ptrdiff_t k = -1; k <= 1; k++) {
                std::ptrdiff_t j = static_cast<std::ptrdiff_t>(i) + k;
                if (j >= 0 && j < static_cast<std::ptrdiff_t>(raw.size())) {
                    sum += raw[static_cast<std::size_t>(j)];
                    count++;
                }
            }
            env.values[i] = sum / static_cast<float>(count);
        }
        return env;
    }

    std::vector<float> buildOnsetStrength(Envelope const& env) {
        std::vector<float> onset(env.values.size(), 0.f);
        for (std::size_t i = 1; i < env.values.size(); i++) {
            onset[i] = std::max(0.f, env.values[i] - env.values[i - 1]);
        }
        return onset;
    }

    struct Peak {
        double time;      // seconds (frame position + parabolic refinement)
        float strength;
    };

    /// Peak-pick the onset envelope with a local adaptive threshold.
    std::vector<Peak> pickPeaks(std::vector<float> const& onset, double framesPerSecond) {
        std::vector<Peak> peaks;
        if (onset.size() < 3) return peaks;

        std::size_t const radius = static_cast<std::size_t>(std::llround(0.5 * framesPerSecond));
        std::size_t const minDist = static_cast<std::size_t>(std::ceil(kMinOnsetDistance * framesPerSecond));

        for (std::size_t i = 1; i + 1 < onset.size(); i++) {
            if (onset[i] <= onset[i - 1] || onset[i] < onset[i + 1]) continue;

            // local statistics for the adaptive threshold
            std::size_t a = (i > radius) ? i - radius : 0;
            std::size_t b = std::min(onset.size() - 1, i + radius);
            double mean = 0.0;
            for (std::size_t j = a; j <= b; j++) mean += onset[j];
            mean /= static_cast<double>(b - a + 1);
            double var = 0.0;
            for (std::size_t j = a; j <= b; j++) {
                double d = onset[j] - mean;
                var += d * d;
            }
            var /= static_cast<double>(b - a + 1);
            float threshold = static_cast<float>(mean + 0.55 * std::sqrt(var));

            if (onset[i] < threshold || onset[i] <= 0.04f) continue;

            // parabolic interpolation for sub-frame peak position
            float y0 = onset[i - 1], y1 = onset[i], y2 = onset[i + 1];
            float denominator = (y0 - 2.f * y1 + y2);
            float shift = 0.f;
            if (std::abs(denominator) > 1e-6f) {
                shift = 0.5f * (y0 - y2) / denominator;
                shift = std::clamp(shift, -1.f, 1.f);
            }

            // merge with the previous peak if they are too close
            if (!peaks.empty() && (i - static_cast<std::size_t>(std::llround(peaks.back().time * framesPerSecond))) < minDist) {
                if (onset[i] > peaks.back().strength) {
                    peaks.back() = { (static_cast<double>(i) + shift) / framesPerSecond, onset[i] };
                }
                continue;
            }
            peaks.push_back({ (static_cast<double>(i) + shift) / framesPerSecond, onset[i] });
        }
        return peaks;
    }

    /// Average onset score at `lag` frames, normalized by frame count.
    double autocorrelationScore(std::vector<float> const& onset, std::size_t lag) {
        if (lag == 0 || lag >= onset.size()) return 0.0;
        double score = 0.0;
        for (std::size_t i = 0; i + lag < onset.size(); i++) {
            score += static_cast<double>(onset[i]) * static_cast<double>(onset[i + lag]);
        }
        return score / static_cast<double>(onset.size() - lag);
    }

    /// Coarse BPM via onset autocorrelation with octave correction.
    float detectCoarseBpm(std::vector<float> const& onset, double framesPerSecond) {
        const float step = 0.5f;
        float bestBpm = 120.f;
        double bestScore = -1.0;
        for (float bpm = kMinBpm; bpm <= kMaxBpm; bpm += step) {
            auto const lag = static_cast<std::size_t>(std::llround(60.0 / bpm * framesPerSecond));
            double score = autocorrelationScore(onset, lag);
            if (score > bestScore) {
                bestScore = score;
                bestBpm = bpm;
            }
        }
        double doubleScore = autocorrelationScore(onset, static_cast<std::size_t>(std::llround(60.0 / (bestBpm * 2.f) * framesPerSecond)));
        double halfScore = autocorrelationScore(onset, static_cast<std::size_t>(std::llround(60.0 / (bestBpm * 0.5f) * framesPerSecond)));
        if (bestBpm * 2.f <= kMaxBpm && doubleScore > bestScore * 0.85) {
            bestBpm *= 2.f;
        }
        else if (bestBpm * 0.5f >= kMinBpm && halfScore > bestScore * 1.15) {
            bestBpm *= 0.5f;
        }
        return bestBpm;
    }

    /// Refine the beat period (in seconds) using median inter-onset intervals.
    double refinePeriod(std::vector<Peak> const& peaks, double coarsePeriod) {
        if (peaks.size() < 2) return coarsePeriod;

        std::vector<double> candidates;
        candidates.reserve(peaks.size() * 4);
        std::size_t const maxLookahead = std::min<std::size_t>(peaks.size(), 32);

        for (std::size_t i = 0; i < peaks.size(); i++) {
            for (std::size_t j = i + 1; j < peaks.size() && j - i <= maxLookahead; j++) {
                double dt = peaks[j].time - peaks[i].time;
                double k = std::round(dt / coarsePeriod);
                if (k < 1.0) continue;
                double period = dt / k;
                // only keep candidates close to the coarse estimate
                if (std::abs(period - coarsePeriod) / coarsePeriod < 0.12) {
                    candidates.push_back(period);
                }
            }
        }
        if (candidates.empty()) return coarsePeriod;

        std::sort(candidates.begin(), candidates.end());
        return candidates[candidates.size() / 2]; // median
    }

    /// Find the grid offset in [0, periodSeconds) that maximizes onset energy on the grid.
    double phaseAlign(std::vector<float> const& onset, double framesPerSecond, double periodSeconds) {
        std::size_t const periodFrames = static_cast<std::size_t>(std::llround(periodSeconds * framesPerSecond));
        if (periodFrames == 0) return 0.0;

        auto gridScore = [&](std::size_t offset) {
            double score = 0.0;
            for (std::size_t i = offset; i < onset.size(); i += periodFrames) {
                // sum a small window so grid quantization does not kill the score
                for (std::ptrdiff_t k = -1; k <= 1; k++) {
                    std::ptrdiff_t j = static_cast<std::ptrdiff_t>(i) + k;
                    if (j >= 0 && j < static_cast<std::ptrdiff_t>(onset.size())) {
                        score += onset[static_cast<std::size_t>(j)];
                    }
                }
            }
            return score;
        };

        std::size_t bestOffset = 0;
        double bestScore = -1.0;
        for (std::size_t offset = 0; offset < periodFrames; offset++) {
            double score = gridScore(offset);
            if (score > bestScore) {
                bestScore = score;
                bestOffset = offset;
            }
        }
        return static_cast<double>(bestOffset) / framesPerSecond;
    }

    float envelopeAt(Envelope const& env, double timeSeconds) {
        double index = timeSeconds * env.framesPerSecond;
        auto i = static_cast<std::size_t>(std::clamp(index, 0.0, static_cast<double>(env.values.size() - 1)));
        return env.values[i];
    }
}

BeatAnalysis BeatAnalyzer::analyzePcm(float const* mono, std::size_t frameCount, unsigned sampleRate) {
    BeatAnalysis info;
    if (!mono || frameCount < kWindow || sampleRate == 0) {
        info.error = "Not enough audio data to analyze";
        return info;
    }
    info.durationSeconds = static_cast<float>(frameCount) / static_cast<float>(sampleRate);

    Envelope env = buildEnvelope(mono, frameCount, sampleRate);
    if (env.values.size() < 8) {
        info.error = "Audio track is too short to analyze";
        return info;
    }

    std::vector<float> onset = buildOnsetStrength(env);
    float onsetSum = std::accumulate(onset.begin(), onset.end(), 0.f);
    if (onsetSum <= 1e-4f) {
        info.error = "No beats detected (is the track silent?)";
        return info;
    }

    std::vector<Peak> peaks = pickPeaks(onset, env.framesPerSecond);

    float coarseBpm = detectCoarseBpm(onset, env.framesPerSecond);
    double coarsePeriod = 60.0 / static_cast<double>(coarseBpm);
    double period = refinePeriod(peaks, coarsePeriod);

    // clamp to a sane range and derive the final BPM
    period = std::clamp(period, 60.0 / kMaxBpm, 60.0 / kMinBpm);
    info.bpm = static_cast<float>(60.0 / period);

    double offset = phaseAlign(onset, env.framesPerSecond, period);

    // Build the beat grid and per-beat energies
    float maxEnergy = 1e-6f;
    for (double t = offset; t < info.durationSeconds; t += period) {
        maxEnergy = std::max(maxEnergy, envelopeAt(env, t));
    }
    for (double t = offset; t < info.durationSeconds - 0.01; t += period) {
        info.beatTimes.push_back(static_cast<float>(t));
        info.beatEnergy.push_back(std::clamp(envelopeAt(env, t) / maxEnergy, 0.f, 1.f));
    }

    // Heuristic confidence: how peaky the onset envelope is, scaled into 0..1
    float onsetMax = *std::max_element(onset.begin(), onset.end());
    double onsetMean = onsetSum / onset.size();
    float peakiness = onsetMax > 0.f ? static_cast<float>(1.0 - onsetMean / onsetMax) : 0.f;
    info.confidence = std::clamp(peakiness * 0.7f + (info.beatTimes.size() >= 16 ? 0.3f : 0.15f), 0.f, 1.f);

    if (info.beatTimes.empty()) {
        info.error = "Could not align a beat grid to this track";
        return info;
    }

    info.ok = true;
    return info;
}

BeatAnalysis BeatAnalyzer::analyzeFile(std::filesystem::path const& path) {
    BeatAnalysis info;

    std::error_code ec;
    if (!std::filesystem::is_regular_file(path, ec) || ec) {
        info.error = "MP3 file not found: " + path.string();
        return info;
    }

    drmp3 mp3{};
#ifdef _WIN32
    bool opened = drmp3_init_file_w(&mp3, path.c_str(), nullptr);
#else
    bool opened = drmp3_init_file(&mp3, path.string().c_str(), nullptr);
#endif
    if (!opened) {
        info.error = "Failed to decode MP3 (corrupt or unsupported file)";
        return info;
    }

    drmp3_uint64 frameCount = drmp3_get_pcm_frame_count(&mp3);
    unsigned const channels = mp3.channels;
    unsigned const sampleRate = mp3.sampleRate;

    // Safety cap: never analyze more than 10 minutes of audio
    drmp3_uint64 const maxFrames = static_cast<drmp3_uint64>(sampleRate) * 60 * 10;
    if (frameCount > maxFrames) frameCount = maxFrames;

    if (frameCount == 0 || channels == 0 || sampleRate == 0) {
        drmp3_uninit(&mp3);
        info.error = "MP3 file appears to be empty";
        return info;
    }

    std::vector<float> pcm(static_cast<std::size_t>(frameCount) * channels);
    drmp3_uint64 const framesRead = drmp3_read_pcm_frames_f32(&mp3, frameCount, pcm.data());
    drmp3_uninit(&mp3);

    std::vector<float> mono(static_cast<std::size_t>(framesRead));
    for (std::size_t i = 0; i < mono.size(); i++) {
        float sum = 0.f;
        for (unsigned c = 0; c < channels; c++) {
            sum += pcm[i * channels + c];
        }
        mono[i] = sum / static_cast<float>(channels);
    }

    return analyzePcm(mono.data(), mono.size(), sampleRate);
}
}
