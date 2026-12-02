#pragma once
#include <juce_audio_formats/juce_audio_formats.h>
#include <array>
#include <atomic>
#include <memory>
#include <vector>

// ---------------------------------------------------------------------------
// One sound. Never changed after creation, so UI and audio threads can share it.
struct SampleData
{
    juce::AudioBuffer<float> buffer;
    double sampleRate = 44100.0;
    juce::String id;          // "kick/Kick (Hard)" for built-in sounds, full path for user files
    juce::String name;        // "Kick (Hard)"
    int category = -1;        // index in categories, -1 for user files
    int chokeClass = 0;       // 1 closed hat, 2 open hat, 3 cymbal, 4 open cymbal
    std::vector<float> peaks; // waveform overview, 0..1
    juce::String expansion;   // expansion name, empty for the sounds built into KERV
};

using SamplePtr = std::shared_ptr<const SampleData>;

struct Category
{
    const char* key;
    const char* label;
};

constexpr int numCategories = 12;
constexpr std::array<Category, numCategories> categories { {
    { "conga",   "Conga" },
    { "cowbell", "Cowbell" },
    { "crash",   "Crash" },
    { "cymbal",  "Cymbal" },
    { "fx",      "FX" },
    { "hihat",   "Hihat" },
    { "kick",    "Kick" },
    { "percs",   "Percs" },
    { "rim",     "Rim" },
    { "clap",    "Clap" },
    { "snare",   "Snare" },
    { "tom",     "Tom" },
} };

namespace Cat { enum { Conga, Cowbell, Crash, Cymbal, FX, Hihat, Kick, Percs, Rim, Clap, Snare, Tom }; }

// An installed sound bank (Documents/KERV/Expansions/<name>/).
//   expansion.xml            <KERVEXPANSION name="..." author="..." version="..." url="..."/>
//   Sounds/<category>/*.wav  category = kick, snare, rim, clap, hihat, cymbal, crash, conga, cowbell, percs, tom, fx
//   Kits/*.kervpreset        optional kits that use the sounds
// A .kervx file is that folder zipped.
struct Expansion
{
    juce::String name, author, version, url;
    juce::File folder;
    int numSounds = 0;
    std::vector<std::shared_ptr<const juce::XmlElement>> kits;
};

// The sounds built into KERV plus the installed expansions.
class Library
{
public:
    static Library& get();

    std::vector<SamplePtr> all() const;
    SamplePtr find (const juce::String& id) const;
    std::vector<SamplePtr> inCategory (int category) const;

    // ---- Expansions ----
    static juce::File expansionsFolder();
    std::vector<Expansion> expansions() const;
    bool importExpansion (const juce::File& kervx, juce::String& message); // message = name or error
    bool removeExpansion (const juce::String& name);
    int getRevision() const { return revision.load(); }                     // changes when expansions change
    static constexpr const char* expansionExtension = ".kervx";

    // Shared helpers
    static SamplePtr decode (juce::AudioFormatManager&, std::unique_ptr<juce::InputStream>,
                             const juce::String& id, const juce::String& name, int category);
    static int chokeClassFor (int category, const juce::String& name);

private:
    Library();
    void loadExpansion (const juce::File& folder);
    void scanExpansions();

    mutable juce::CriticalSection lock;
    std::vector<SamplePtr> samples;
    std::vector<Expansion> installed;
    std::atomic<int> revision { 0 };
};
