#pragma once

/**
 * @file BeatAnalyzer.hpp
 * @brief Lightweight MP3 beat detection built on dr_mp3.
 *
 * Decodes an MP3 to mono PCM, builds a short-window energy envelope and
 * picks out onsets. BPM is estimated with an autocorrelation of the onset
 * envelope, the beat grid is phase-aligned to the strongest onset pattern,
 * and per-beat energies are normalized for the layout generator.
 */
#include <filesystem>
#include <string>
#include <vector>

namespace wavegen {

    struct BeatAnalysis {
        bool ok = false;
        std::string error;            // human readable, set when ok == false

        float durationSeconds = 0.f;  // decoded audio duration
        float bpm = 0.f;              // detected tempo
        float confidence = 0.f;       // 0..1 heuristic confidence in the detected BPM

        std::vector<float> beatTimes; // beat grid timestamps in seconds
        std::vector<float> beatEnergy;// normalized energy per beat (0..1), same size as beatTimes
    };

    class BeatAnalyzer {
    public:
        /// Decode and analyze an MP3 file. Never throws; check BeatAnalysis::ok.
        static BeatAnalysis analyzeFile(std::filesystem::path const& path);

        /// Analyze already-decoded mono float PCM. Exposed for testing and reuse.
        static BeatAnalysis analyzePcm(float const* mono, std::size_t frameCount, unsigned sampleRate);
    };
}
