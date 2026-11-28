#pragma once

/**
 * @file WaveGenPopup.hpp
 * @brief The "Wave Generator" editor popup.
 *
 * Pick an MP3, choose a difficulty, press Generate. The layout is placed
 * straight into the open level (see WaveGenerator).
 */
#include <Geode/Geode.hpp>
#include <Geode/ui/Popup.hpp>
#include <Geode/utils/file.hpp>
#include <Geode/utils/async.hpp>

#include <filesystem>

// GD binding class (declared in Geode/binding/LevelEditorLayer.hpp)
class LevelEditorLayer;

using namespace geode::prelude;

class WaveGenPopup : public Popup {
protected:
    LevelEditorLayer* m_editor = nullptr;
    std::filesystem::path m_mp3Path;
    std::size_t m_difficulty;

    CCLabelBMFont* m_fileLabel = nullptr;
    CCLabelBMFont* m_difficultyLabel = nullptr;
    CCLabelBMFont* m_difficultyDesc = nullptr;
    CCLabelBMFont* m_statusLabel = nullptr;

    async::TaskHolder<Result<std::optional<asp::fs::Path>>> m_pickTask;

    bool init(LevelEditorLayer* editor);

    void updateDifficulty();
    void updateFileLabel();
    void setStatus(std::string const& text);

    void onPickFile(CCObject*);
    void onDifficultyLeft(CCObject*);
    void onDifficultyRight(CCObject*);
    void onGenerate(CCObject*);

public:
    static WaveGenPopup* create(LevelEditorLayer* editor);
};
