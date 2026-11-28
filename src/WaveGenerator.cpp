#include "WaveGenerator.hpp"
#include "BeatAnalyzer.hpp"
#include "Difficulty.hpp"
#include "ObjectIDs.hpp"

#include <Geode/Geode.hpp>
#include <Geode/binding/LevelEditorLayer.hpp>
#include <Geode/binding/GameObject.hpp>

#include <algorithm>
#include <cmath>
#include <random>
#include <vector>

using namespace geode::prelude;

namespace wavegen {
namespace {
    // ---- Layout constants -------------------------------------------------
    constexpr float kPortalX          = 60.f;   // wave portal distance from level start
    constexpr float kBaseCenterY      = 150.f;  // corridor rest height (1 block = 30u)
    constexpr float kCorridorDrift    = 55.f;   // how far the corridor sways off center
    constexpr float kMinCenterY       = 80.f;   // corridor never goes fully off screen
    constexpr float kMaxCenterY       = 222.f;
    constexpr float kSpikeOffset      = 15.f;   // spike sprite half size
    constexpr int   kMaxObjects       = 6000;   // safety cap on placed objects
    constexpr float kMinSpeedGap      = 2.0f;   // seconds between two speed portal changes
    constexpr float kMinFirstChange   = 2.0f;   // no speed changes in the first seconds
    constexpr std::size_t kFirstObstacleSlot = 2; // leave the start alone

    /// Approximate GD horizontal speeds (units/second) per speed multiplier.
    float speedForMultiplier(int multiplier) {
        switch (multiplier) {
            case 1:  return 251.2f;
            case 2:  return 429.5f;
            case 3:  return 610.0f;
            case 4:  return 765.0f;
            default: return 251.2f;
        }
    }

    int speedPortalId(int multiplier) {
        switch (multiplier) {
            case 1:  return ids::SPEED_1X;
            case 2:  return ids::SPEED_2X;
            case 3:  return ids::SPEED_3X;
            case 4:  return ids::SPEED_4X;
            default: return ids::SPEED_1X;
        }
    }

    /// Gentle deterministic corridor sway so the layout feels hand-placed.
    float corridorCenterAt(float time) {
        float drift = std::sin(time * 0.90f + 1.7f) * 0.6f + std::sin(time * 0.33f + 0.4f) * 0.4f;
        return std::clamp(kBaseCenterY + drift * kCorridorDrift, kMinCenterY, kMaxCenterY);
    }

    struct SpeedChange {
        float time;   // seconds into the song
        int   mul;    // speed multiplier (1..4)
    };

    /// Choose speed portal changes from per-beat energy.
    /// High energy -> faster sections, low energy -> calmer ones.
    /// Requires 2 consecutive beats at the new tier before committing to it.
    std::vector<SpeedChange> pickSpeedChanges(BeatAnalysis const& analysis, DifficultyConfig const& cfg) {
        std::vector<SpeedChange> changes;
        int current = 1;
        int pending = -1;
        int pendingCount = 0;
        float lastChange = -1000.f;

        for (std::size_t i = 0; i < analysis.beatTimes.size(); i++) {
            float e = analysis.beatEnergy[i];
            int tier = (e < 0.50f) ? 1 : (e < 0.75f ? 2 : 3);
            tier = std::min(tier, cfg.maxSpeed);

            float t = analysis.beatTimes[i];
            if (tier == current) {
                pending = -1;
                pendingCount = 0;
                continue;
            }
            if (tier == pending) {
                pendingCount++;
            }
            else {
                pending = tier;
                pendingCount = 1;
            }
            if (pendingCount >= 2 && (t - lastChange) >= kMinSpeedGap && t >= kMinFirstChange) {
                changes.push_back({ t, tier });
                current = tier;
                lastChange = t;
                pending = -1;
                pendingCount = 0;
            }
        }
        return changes;
    }

    struct IntegratedTimes {
        std::vector<float> slotX;   // x (relative) for every obstacle slot
        std::vector<float> changeX; // x (relative) for every speed change
    };

    /// Walk slots + speed changes in time order, integrating distance with the
    /// active speed so x positions match where the wave actually will be.
    IntegratedTimes integrateTimeline(
        std::vector<float> const& slotTimes,
        std::vector<SpeedChange> const& changes
    ) {
        struct Event { float time; bool isChange; std::size_t index; };
        std::vector<Event> events;
        events.reserve(slotTimes.size() + changes.size());
        for (std::size_t i = 0; i < slotTimes.size(); i++) events.push_back({ slotTimes[i], false, i });
        for (std::size_t i = 0; i < changes.size(); i++)   events.push_back({ changes[i].time, true, i });
        std::stable_sort(events.begin(), events.end(), [](Event const& a, Event const& b) {
            return a.time < b.time;
        });

        IntegratedTimes out;
        out.slotX.assign(slotTimes.size(), 0.f);
        out.changeX.assign(changes.size(), 0.f);

        float speed = speedForMultiplier(1);
        double x = 0.0;
        float t = 0.f;
        for (Event const& ev : events) {
            float dt = ev.time - t;
            if (dt > 0.f) {
                x += static_cast<double>(dt) * static_cast<double>(speed);
                t = ev.time;
            }
            if (ev.isChange) {
                out.changeX[ev.index] = static_cast<float>(x);
                speed = speedForMultiplier(changes[ev.index].mul);
            }
            else {
                out.slotX[ev.index] = static_cast<float>(x);
            }
        }
        return out;
    }

    GameObject* placeObject(LevelEditorLayer* editor, int objectId, float x, float y, bool rotate180) {
        auto* obj = editor->createObject(objectId, ccp(x, y), /* noUndo = */ true);
        if (obj != nullptr && rotate180) {
            obj->setRotation(180.f);
        }
        return obj;
    }
}

GenerationResult WaveGenerator::generate(LevelEditorLayer* editor, GenerationOptions const& options) {
    GenerationResult result;

    if (editor == nullptr) {
        result.error = "No active editor layer";
        return result;
    }

    auto difficultyIndex = std::min(options.difficultyIndex, DIFFICULTIES.size() - 1);
    DifficultyConfig const& cfg = DIFFICULTIES[difficultyIndex];
    result.difficultyName = cfg.name;
    result.corridorHeight = cfg.corridorHeight;

    // ---- 1. Analyze the song ----------------------------------------------
    BeatAnalysis analysis = BeatAnalyzer::analyzeFile(options.mp3Path);
    if (!analysis.ok) {
        result.error = analysis.error;
        return result;
    }
    result.bpm = analysis.bpm;
    result.beatInterval = 60.f / analysis.bpm;

    double const period = 60.0 / static_cast<double>(analysis.bpm);
    float const gridOffset = analysis.beatTimes.front();

    // ---- 2. Speed portals from energy sections -----------------------------
    std::vector<SpeedChange> speedChanges = pickSpeedChanges(analysis, cfg);

    // ---- 3. Obstacle slots on the beat grid --------------------------------
    float const spacing = std::max(cfg.beatSpacing, 0.25f);
    std::vector<float> slotTimes;
    for (double t = gridOffset; t < analysis.durationSeconds - 0.05; t += period * spacing) {
        slotTimes.push_back(static_cast<float>(t));
    }

    IntegratedTimes timeline = integrateTimeline(slotTimes, speedChanges);

    // ---- 4. Place everything ------------------------------------------------
    std::mt19937 rng(options.seed);
    std::uniform_real_distribution<float> unit(0.f, 1.f);

    auto placePortal = [&](int objectId, float x, float y) {
        if (placeObject(editor, objectId, x, y, false) != nullptr) {
            result.objectsPlaced++;
            return true;
        }
        return false;
    };

    // The wave portal, always at the corridor's resting height at t=0
    if (placePortal(ids::PORTAL_WAVE, kPortalX, corridorCenterAt(0.f))) {
        // portal placed
    }

    for (std::size_t i = 0; i < speedChanges.size(); i++) {
        float x = kPortalX + timeline.changeX[i];
        float y = corridorCenterAt(speedChanges[i].time);
        if (placePortal(speedPortalId(speedChanges[i].mul), x, y)) {
            result.speedPortals++;
        }
    }

    std::size_t placedRows = 0;
    for (std::size_t slot = kFirstObstacleSlot; slot < slotTimes.size(); slot++) {
        if (result.objectsPlaced >= kMaxObjects) break;

        float t = slotTimes[slot];
        float x = kPortalX + timeline.slotX[slot];

        // density: skip some rows entirely on easier difficulties
        if (unit(rng) < cfg.skipChance) continue;

        float gap = cfg.corridorHeight * (0.92f + 0.16f * unit(rng));
        float center = corridorCenterAt(t);

        bool bothSides = unit(rng) < cfg.bothSidesChance;
        bool ceilingOnly = !bothSides && (slot % 2 == 0);

        float ceilingY = center + gap * 0.5f + kSpikeOffset;
        float floorY   = center - gap * 0.5f - kSpikeOffset;

        if (bothSides || ceilingOnly) {
            if (placeObject(editor, ids::SPIKE, x, ceilingY, true) != nullptr) result.objectsPlaced++;
        }
        if (bothSides || !ceilingOnly) {
            if (placeObject(editor, ids::SPIKE, x, floorY, false) != nullptr) result.objectsPlaced++;
        }
        placedRows++;

        // occasional off-beat pair on harder difficulties
        if (cfg.offBeatChance > 0.f && unit(rng) < cfg.offBeatChance && result.objectsPlaced + 2 <= kMaxObjects) {
            float halfT = t + static_cast<float>(period * spacing * 0.5);
            if (halfT < analysis.durationSeconds - 0.05f) {
                // sample the corridor at the half-beat time by re-integrating: the
                // error vs. a fresh integration is sub-block, so reuse slot speed math
                // estimate the position at the half-beat using the speed at this section
                int mul = 1;
                for (auto& change : speedChanges) {
                    if (change.time <= halfT) mul = change.mul;
                }
                float halfX = x + 0.5f * spacing * static_cast<float>(period) * speedForMultiplier(mul);

                float halfCenter = corridorCenterAt(halfT);
                float halfGap = gap * 1.15f; // slightly kinder half-beat gaps
                if (placeObject(editor, ids::SPIKE, halfX, halfCenter + halfGap * 0.5f + kSpikeOffset, true) != nullptr) result.objectsPlaced++;
                if (placeObject(editor, ids::SPIKE, halfX, halfCenter - halfGap * 0.5f - kSpikeOffset, false) != nullptr) result.objectsPlaced++;
                placedRows++;
            }
        }
    }

    result.beatsPlaced = static_cast<int>(placedRows);
    result.ok = true;
    log::info(
        "WaveGenerator: placed {} objects ({} speed portals, {} obstacle rows) at ~{} BPM for '{}'",
        result.objectsPlaced, result.speedPortals, placedRows, analysis.bpm, result.difficultyName
    );
    return result;
}
}
