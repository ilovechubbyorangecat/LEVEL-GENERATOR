#pragma once

/**
 * @file WaveGenerator.hpp
 * @brief Generates a wave layout into the current editor level.
 *
 * Pipeline:
 *   1. Analyze the MP3 (see BeatAnalyzer) -> BPM, beat grid, per-beat energy
 *   2. Pick speed portal tiers from energy sections (capped by difficulty)
 *   3. Walk the song once, integrating distance over the changing wave speed,
 *      so objects are placed exactly where the wave will be at each beat
 *   4. Place the wave portal, speed portals and spike rows via the editor's
 *      createObject() so they become regular undoable-ish level objects
 */
#include <filesystem>
#include <string>
#include <cstddef>
#include <cstdint>

class LevelEditorLayer;

namespace wavegen {

    struct GenerationOptions {
        std::filesystem::path mp3Path;      // MP3 to analyze
        std::size_t difficultyIndex = 2;    // index into DIFFICULTIES (default: Hard)
        std::uint32_t seed = 0xC0FFEEu;     // layout randomness seed (reproducible)
    };

    struct GenerationResult {
        bool ok = false;
        std::string error;                  // human readable, set when ok == false

        float bpm = 0.f;                    // detected tempo
        float beatInterval = 0.f;           // seconds per beat
        float corridorHeight = 0.f;         // corridor gap used
        int   beatsPlaced = 0;              // slots that received obstacles
        int   speedPortals = 0;             // speed portals placed
        int   objectsPlaced = 0;            // total objects created (incl. wave portal)
        std::string difficultyName;         // difficulty used
    };

    class WaveGenerator {
    public:
        /// Generate and place the layout. Editor must be the active editor layer.
        /// Objects are placed with the undo system bypassed (bulk placement);
        /// use undo normally for anything else, or re-generate by hand.
        static GenerationResult generate(LevelEditorLayer* editor, GenerationOptions const& options);
    };
}
