#pragma once

/**
 * @file ObjectIDs.hpp
 * @brief Geometry Dash object IDs used by the wave generator.
 *
 * These IDs are stable across GD 2.1/2.2 on every platform.
 * Keep them in one place so they are easy to audit and tweak.
 */
namespace wavegen::ids {
    // Gameplay objects
    inline constexpr int SPIKE        = 1;    // regular spike (30x30)
    inline constexpr int BLOCK        = 2;    // solid block, used for decorative frame accents

    // Gamemode portals
    inline constexpr int PORTAL_WAVE  = 299;  // switches the player into wave mode

    // Speed portals
    inline constexpr int SPEED_0_5X   = 200;  // slow portal
    inline constexpr int SPEED_1X     = 201;  // normal portal
    inline constexpr int SPEED_2X     = 202;  // fast portal
    inline constexpr int SPEED_3X     = 203;  // faster portal
    inline constexpr int SPEED_4X     = 133;  // fastest portal
}
