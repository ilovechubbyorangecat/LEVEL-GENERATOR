/**
 * @file main.cpp
 * @brief Geode mod entry point and editor integration.
 *
 * Adds a small "Wave Gen" button to the editor. The button opens the
 * Wave Generator popup (see WaveGenPopup), which places a wave layout
 * generated from an MP3 file straight into the open level.
 */
#include <Geode/Geode.hpp>
#include <Geode/modify/EditorUI.hpp>
#include <Geode/binding/LevelEditorLayer.hpp>
#include <Geode/binding/ButtonSprite.hpp>
#include <Geode/binding/CCMenuItemSpriteExtra.hpp>

#include "WaveGenPopup.hpp"

using namespace geode::prelude;

class $modify(WaveGeneratorEditorButton, EditorUI) {
    bool init(LevelEditorLayer* editorLayer) {
        if (!EditorUI::init(editorLayer)) {
            return false;
        }

        auto winSize = CCDirector::sharedDirector()->getWinSize();

        auto buttonSprite = ButtonSprite::create("Wave Gen", "bigFont.fnt", "GJ_button_03.png", 0.7f);
        buttonSprite->setScale(0.6f);

        auto button = CCMenuItemSpriteExtra::create(
            buttonSprite,
            this,
            menu_selector(WaveGeneratorEditorButton::onWaveGeneratorPressed)
        );

        auto menu = CCMenu::create();
        menu->setID("wave-generator-menu"_spr);
        menu->addChild(button);
        // top-left, just under the editor's back button
        menu->setPosition(ccp(34.f, winSize.height - 60.f));
        this->addChild(menu);

        log::debug("Wave Generator: editor button added");
        return true;
    }

    void onWaveGeneratorPressed(CCObject*) {
        auto popup = WaveGenPopup::create(this->m_editorLayer);
        if (popup != nullptr) {
            popup->show();
        }
    }
};
