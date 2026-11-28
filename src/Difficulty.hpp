#pragma once

/**
 * @file Difficulty.hpp
 * @brief Difficulty table for generated wave layouts.
 *
 * Every entry scales two things:
 *   - corridorHeight: vertical gap between ceiling/floor spikes (1 block = 30 units)
 *   - obstacle density: how many grid positions get obstacles and how often
 *     off-beat extras are added
 *
 * maxSpeed caps the automatic speed portals for that difficulty (1 = normal, 4 = fastest).
 */
#include <array>
#include <cstddef>

namespace wavegen {
    struct DifficultyConfig {
        char const* name;          // shown in the UI
        float corridorHeight;      // gap in game units between opposing spikes
        float beatSpacing;         // minimum beats between obstacle rows (1 = every beat)
        float offBeatChance;       // chance of an extra half-beat obstacle pair
        float bothSidesChance;     // chance an obstacle row uses both ceiling and floor
        float skipChance;          // chance to skip an eligible beat (thins density)
        int   maxSpeed;            // highest auto speed portal tier (1..4)
    };

    inline constexpr std::array<DifficultyConfig, 8> DIFFICULTIES = {{
        // name           corridor  beats  offbeat both    skip   maxSpeed
        { "Easy",          170.f,   2.0f,  0.00f,  0.50f,  0.30f, 2 },
        { "Medium",        140.f,   1.5f,  0.05f,  0.55f,  0.20f, 2 },
        { "Hard",          115.f,   1.0f,  0.15f,  0.65f,  0.10f, 3 },
        { "Harder",         95.f,   1.0f,  0.25f,  0.70f,  0.05f, 3 },
        { "Insane",         78.f,   1.0f,  0.35f,  0.78f,  0.00f, 3 },
        { "Easy Demon",     62.f,   1.0f,  0.45f,  0.82f,  0.00f, 4 },
        { "Hard Demon",     50.f,   0.5f,  0.60f,  0.86f,  0.00f, 4 },
        { "Extreme Demon",  40.f,   0.5f,  0.75f,  0.90f,  0.00f, 4 },
    }};

    inline constexpr std::size_t DEFAULT_DIFFICULTY_INDEX = 2; // Hard

    /// Descriptor shown under the difficulty name in the popup.
    inline const char* describeDifficulty(DifficultyConfig const& cfg) {
        if (cfg.corridorHeight >= 150.f) return "Loose corridor, sparse obstacles";
        if (cfg.corridorHeight >= 120.f) return "Comfortable corridor, steady beats";
        if (cfg.corridorHeight >= 100.f) return "Tight corridor, on-beat obstacles";
        if (cfg.corridorHeight >= 70.f)  return "Tight corridor, off-beat spikes";
        return "Very tight corridor, brutal density";
    }
}
