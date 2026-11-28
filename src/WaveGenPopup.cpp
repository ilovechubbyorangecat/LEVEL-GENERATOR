#include "WaveGenPopup.hpp"

#include <cmath>
#include "Difficulty.hpp"
#include "WaveGenerator.hpp"

#include <Geode/Geode.hpp>
#include <Geode/loader/Dirs.hpp>
#include <Geode/ui/Notification.hpp>
#include <Geode/binding/LevelEditorLayer.hpp>
#include <Geode/binding/ButtonSprite.hpp>
#include <Geode/binding/CCMenuItemSpriteExtra.hpp>
#include <Geode/binding/FLAlertLayer.hpp>
#include <fmt/format.h>

using namespace geode::prelude;

namespace {
    constexpr float kPopupWidth = 340.f;
    constexpr float kPopupHeight = 280.f;

    CCLabelBMFont* makeLabel(char const* text, char const* font, float scale, ccColor3B color) {
        auto* label = CCLabelBMFont::create(text, font);
        label->setScale(scale);
        label->setColor(color);
        return label;
    }

    std::string truncate(std::string const& text, std::size_t maxLength) {
        if (text.size() <= maxLength) return text;
        return "..." + text.substr(text.size() - (maxLength - 3));
    }
}

WaveGenPopup* WaveGenPopup::create(LevelEditorLayer* editor) {
    auto* popup = new WaveGenPopup();
    if (popup->init(editor)) {
        popup->autorelease();
        return popup;
    }
    delete popup;
    return nullptr;
}

bool WaveGenPopup::init(LevelEditorLayer* editor) {
    if (!Popup::init(kPopupWidth, kPopupHeight)) return false;
    m_editor = editor;
    m_difficulty = wavegen::DEFAULT_DIFFICULTY_INDEX;
    m_noElasticity = true;
    this->setTitle("Wave Generator");

    // Subtitle
    auto* subtitle = makeLabel("Generate a wave layout from an MP3", "chatFont.fnt", 0.65f, ccColor3B{ 200, 200, 200 });
    m_mainLayer->addChildAtPosition(subtitle, Anchor::Center, ccp(0.f, 96.f));

    // MP3 file row
    auto* chooseSpr = ButtonSprite::create("Choose MP3...", "bigFont.fnt", "GJ_button_05.png", 0.8f);
    chooseSpr->setScale(0.75f);
    auto* chooseBtn = CCMenuItemSpriteExtra::create(chooseSpr, this, menu_selector(WaveGenPopup::onPickFile));
    m_buttonMenu->addChildAtPosition(chooseBtn, Anchor::Center, ccp(0.f, 58.f));

    m_fileLabel = makeLabel("No MP3 selected", "chatFont.fnt", 0.6f, ccColor3B{ 160, 160, 160 });
    m_mainLayer->addChildAtPosition(m_fileLabel, Anchor::Center, ccp(0.f, 28.f));

    // Difficulty selector row (label + arrow buttons)
    auto diffCaption = makeLabel("Difficulty", "chatFont.fnt", 0.55f, ccColor3B{ 180, 180, 180 });
    m_mainLayer->addChildAtPosition(diffCaption, Anchor::Center, ccp(0.f, 2.f));

    auto* leftSpr = ButtonSprite::create("<", "bigFont.fnt", "GJ_button_04.png", 1.0f);
    leftSpr->setScale(0.55f);
    auto* leftBtn = CCMenuItemSpriteExtra::create(leftSpr, this, menu_selector(WaveGenPopup::onDifficultyLeft));
    m_buttonMenu->addChildAtPosition(leftBtn, Anchor::Center, ccp(-118.f, -26.f));

    m_difficultyLabel = makeLabel("", "goldFont.fnt", 0.65f, ccColor3B{ 255, 255, 255 });
    m_mainLayer->addChildAtPosition(m_difficultyLabel, Anchor::Center, ccp(0.f, -26.f));

    auto* rightSpr = ButtonSprite::create(">", "bigFont.fnt", "GJ_button_04.png", 1.0f);
    rightSpr->setScale(0.55f);
    auto* rightBtn = CCMenuItemSpriteExtra::create(rightSpr, this, menu_selector(WaveGenPopup::onDifficultyRight));
    m_buttonMenu->addChildAtPosition(rightBtn, Anchor::Center, ccp(118.f, -26.f));

    m_difficultyDesc = makeLabel("", "chatFont.fnt", 0.5f, ccColor3B{ 150, 150, 150 });
    m_mainLayer->addChildAtPosition(m_difficultyDesc, Anchor::Center, ccp(0.f, -48.f));

    // Generate button
    auto* generateSpr = ButtonSprite::create("Generate!", "bigFont.fnt", "GJ_button_01.png", 0.9f);
    generateSpr->setScale(0.8f);
    auto* generateBtn = CCMenuItemSpriteExtra::create(generateSpr, this, menu_selector(WaveGenPopup::onGenerate));
    m_buttonMenu->addChildAtPosition(generateBtn, Anchor::Center, ccp(0.f, -88.f));

    // Status line
    m_statusLabel = makeLabel("Place: wave portal, speed portals & spikes", "chatFont.fnt", 0.45f, ccColor3B{ 140, 140, 140 });
    m_mainLayer->addChildAtPosition(m_statusLabel, Anchor::Center, ccp(0.f, -112.f));

    updateDifficulty();
    updateFileLabel();
    return true;
}

void WaveGenPopup::updateDifficulty() {
    wavegen::DifficultyConfig const& cfg = wavegen::DIFFICULTIES[m_difficulty];
    m_difficultyLabel->setString(cfg.name);
    m_difficultyDesc->setString(wavegen::describeDifficulty(cfg));
}

void WaveGenPopup::updateFileLabel() {
    if (m_mp3Path.empty()) {
        m_fileLabel->setString("No MP3 selected");
        m_fileLabel->setColor(ccColor3B{ 160, 160, 160 });
    }
    else {
        auto const u8name = m_mp3Path.filename().u8string();
        m_fileLabel->setString(truncate(std::string(u8name.begin(), u8name.end()), 44).c_str());
        m_fileLabel->setColor(ccColor3B{ 255, 255, 255 });
    }
}

void WaveGenPopup::setStatus(std::string const& text) {
    if (m_statusLabel != nullptr) {
        m_statusLabel->setString(text.c_str());
    }
}

void WaveGenPopup::onPickFile(CCObject*) {
    m_pickTask.spawn(
        file::pick(file::PickMode::OpenFile, file::FilePickOptions{
            .defaultPath = dirs::getGameDir(),
            .filters = {{ "MP3 Audio", { "*.mp3", "*.MP3" } }},
        }),
        [this](Result<std::optional<asp::fs::Path>> result) {
            if (!result.isOk()) {
                FLAlertLayer::create("Error", fmt::format("Failed to open file picker: {}", result.unwrapErr()), "OK")->show();
                return;
            }
            auto path = std::move(result).unwrap();
            if (path.has_value()) {
                // asp paths are stored as UTF-8; go through u8string for a correct
                // native path on every platform (handles non-ASCII file names)
                auto const utf8 = path->string();
                m_mp3Path = std::filesystem::path(std::u8string(utf8.begin(), utf8.end()));
                setStatus("MP3 selected - ready to generate");
                updateFileLabel();
            }
        }
    );
}

void WaveGenPopup::onDifficultyLeft(CCObject*) {
    m_difficulty = (m_difficulty + wavegen::DIFFICULTIES.size() - 1) % wavegen::DIFFICULTIES.size();
    updateDifficulty();
}

void WaveGenPopup::onDifficultyRight(CCObject*) {
    m_difficulty = (m_difficulty + 1) % wavegen::DIFFICULTIES.size();
    updateDifficulty();
}

void WaveGenPopup::onGenerate(CCObject*) {
    if (m_mp3Path.empty()) {
        setStatus("Pick an MP3 first!");
        return;
    }
    if (m_editor == nullptr) {
        setStatus("No active editor level!");
        return;
    }

    setStatus("Analyzing song & placing objects...");

    wavegen::GenerationOptions options;
    options.mp3Path = m_mp3Path;
    options.difficultyIndex = m_difficulty;
    options.seed = 0xC0FFEEu;

    wavegen::GenerationResult result = wavegen::WaveGenerator::generate(m_editor, options);

    if (!result.ok) {
        setStatus("Generation failed");
        FLAlertLayer::create("Wave Generator", fmt::format("Could not generate layout:\n{}", result.error), "OK")->show();
        return;
    }

    setStatus(fmt::format("Done! ~{} BPM, {} objects", static_cast<int>(std::round(result.bpm)), result.objectsPlaced));
    Notification::create(
        fmt::format("Wave layout placed: {} objects at ~{} BPM ({})", result.objectsPlaced, static_cast<int>(std::round(result.bpm)), result.difficultyName),
        NotificationIcon::Success,
        4.0f
    )->show();
}
