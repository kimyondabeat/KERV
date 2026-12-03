#pragma once
#include <juce_core/juce_core.h>
#include <array>
#include <memory>
#include <vector>
#include "Library.h"

constexpr int numPads = 16;
constexpr int firstPadNote = 60; // pad 1 = MIDI note 60 = C5 (FL Studio names; C3 in Ableton, Logic and Pro Tools)

// "C5", "C#5"... with middle C (60) = C5, like FL Studio
inline juce::String noteName (int n)
{
    static const char* names[] = { "C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B" };
    return juce::String (names[n % 12]) + juce::String (n / 12);
}

// ---------------------------------------------------------------------------
// The 16 pads. Every pad belongs to one category and only takes sounds from it.
// Pads 15 and 16 are "random" pads: each kit decides their category.
struct PadRole
{
    const char* label;
    int category; // -1 = set by the kit
};

constexpr std::array<PadRole, numPads> padRoles { {
    { "Kick",      Cat::Kick },   { "Snare",     Cat::Snare },  { "Rim",       Cat::Rim },   { "Clap",   Cat::Clap },
    { "Hihat",     Cat::Hihat },  { "Cymbal",    Cat::Cymbal }, { "Crash",     Cat::Crash }, { "Conga",  Cat::Conga },
    { "Cowbell",   Cat::Cowbell },{ "Percs",     Cat::Percs },  { "Tom",       Cat::Tom },   { "FX",     Cat::FX },
    { "Conga 2",   Cat::Conga },  { "Cymb Open", Cat::Cymbal }, { "Random 1",  -1 },         { "Random 2", -1 },
} };

// ---------------------------------------------------------------------------
// Kits (presets) are XML:
// <KERVPRESET name><PAD i category sample layer vol pan pitch .../></KERVPRESET>
namespace Presets
{
    std::vector<std::unique_ptr<juce::XmlElement>> factory();
    juce::File userFolder();
    juce::Array<juce::File> userPresets();
    constexpr const char* fileExtension = ".kervpreset";
}
