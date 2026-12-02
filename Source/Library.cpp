#include "DebugLog.h"
#include "Library.h"
#include "BinaryData.h"
#include <algorithm>

namespace
{
    constexpr double maxSeconds = 12.0;
    constexpr int numPeaks = 300;

    std::vector<float> computePeaks (const juce::AudioBuffer<float>& b)
    {
        std::vector<float> p ((size_t) numPeaks, 0.0f);
        const int n = b.getNumSamples();
        if (n == 0)
            return p;

        for (int i = 0; i < numPeaks; ++i)
        {
            const int s = (int) ((juce::int64) i * n / numPeaks);
            const int e = juce::jmax (s + 1, (int) ((juce::int64) (i + 1) * n / numPeaks));
            float m = 0.0f;
            for (int c = 0; c < b.getNumChannels(); ++c)
                m = juce::jmax (m, b.getMagnitude (c, s, e - s));
            p[(size_t) i] = m;
        }

        const float top = *std::max_element (p.begin(), p.end());
        if (top > 0.0f)
            for (auto& v : p) v /= top;
        return p;
    }
}

int Library::chokeClassFor (int category, const juce::String& name)
{
    if (category < 0)
        return 0;

    const juce::String key (categories[(size_t) category].key);
    const auto lower = name.toLowerCase();

    if (key == "hihat")
        return (lower.startsWith ("op") || lower.contains ("open")) ? 2 : 1;
    if (key == "cymbal")
        return (lower.startsWith ("cymb op") || lower.contains ("open")) ? 4 : 3;
    return 0;
}

SamplePtr Library::decode (juce::AudioFormatManager& fm, std::unique_ptr<juce::InputStream> stream,
                           const juce::String& id, const juce::String& name, int category)
{
    if (stream == nullptr)
        return nullptr;

    std::unique_ptr<juce::AudioFormatReader> reader (fm.createReaderFor (std::move (stream)));
    if (reader == nullptr || reader->lengthInSamples <= 1)
        return nullptr;

    const int length = (int) juce::jmin (reader->lengthInSamples, (juce::int64) (reader->sampleRate * maxSeconds));
    const int channels = (int) juce::jlimit (1u, 2u, reader->numChannels);

    auto s = std::make_shared<SampleData>();
    s->buffer.setSize (channels, length);
    reader->read (&s->buffer, 0, length, 0, true, channels > 1);
    s->sampleRate = reader->sampleRate;
    s->id = id;
    s->name = name;
    s->category = category;
    s->chokeClass = chokeClassFor (category, name);
    s->peaks = computePeaks (s->buffer);
    return s;
}

Library& Library::get()
{
    static Library lib;
    return lib;
}

Library::Library()
{
    KERV_LOG ("Library: decoding sounds");
    juce::AudioFormatManager fm;
    fm.registerBasicFormats();

    struct Entry { juce::String file; int resource; int category; };
    std::vector<Entry> entries;

    for (int i = 0; i < BinaryData::namedResourceListSize; ++i)
    {
        const juce::String file (BinaryData::originalFilenames[i]);
        const auto key = file.upToFirstOccurrenceOf ("__", false, false);
        for (int c = 0; c < numCategories; ++c)
            if (key == categories[(size_t) c].key)
                entries.push_back ({ file, i, c });
    }

    std::sort (entries.begin(), entries.end(), [] (const Entry& a, const Entry& b) { return a.file < b.file; });

    for (const auto& e : entries)
    {
        int size = 0;
        const char* data = BinaryData::getNamedResource (BinaryData::namedResourceList[e.resource], size);
        if (data == nullptr || size <= 0)
            continue;

        const auto name = e.file.fromLastOccurrenceOf ("__", false, false).upToLastOccurrenceOf (".", false, false);
        const auto id = juce::String (categories[(size_t) e.category].key) + "/" + name;

        if (auto s = decode (fm, std::make_unique<juce::MemoryInputStream> (data, (size_t) size, false), id, name, e.category))
            samples.push_back (std::move (s));
    }

    scanExpansions();
}

std::vector<SamplePtr> Library::all() const
{
    const juce::ScopedLock sl (lock);
    return samples;
}

SamplePtr Library::find (const juce::String& id) const
{
    const juce::ScopedLock sl (lock);
    for (const auto& s : samples)
        if (s->id == id)
            return s;
    return nullptr;
}

std::vector<SamplePtr> Library::inCategory (int category) const
{
    const juce::ScopedLock sl (lock);
    std::vector<SamplePtr> out;
    for (const auto& s : samples)
        if (s->category == category)
            out.push_back (s);
    return out;
}

// ===========================================================================
// Expansions
juce::File Library::expansionsFolder()
{
    auto dir = juce::File::getSpecialLocation (juce::File::userDocumentsDirectory).getChildFile ("KERV").getChildFile ("Expansions");
    dir.createDirectory();
    return dir;
}

std::vector<Expansion> Library::expansions() const
{
    const juce::ScopedLock sl (lock);
    return installed;
}

void Library::scanExpansions()
{
    auto dirs = expansionsFolder().findChildFiles (juce::File::findDirectories, false);
    dirs.sort();
    for (const auto& d : dirs)
        if (d.getChildFile ("expansion.xml").existsAsFile())
            loadExpansion (d);
}

void Library::loadExpansion (const juce::File& folder)
{
    auto manifest = juce::XmlDocument::parse (folder.getChildFile ("expansion.xml"));
    if (manifest == nullptr || ! manifest->hasTagName ("KERVEXPANSION"))
        return;

    Expansion x;
    x.name = manifest->getStringAttribute ("name", folder.getFileName()).trim();
    x.author = manifest->getStringAttribute ("author", "kimyondabeat");
    x.version = manifest->getStringAttribute ("version", "1.0");
    x.url = manifest->getStringAttribute ("url");
    x.folder = folder;
    KERV_LOG ("Library: loading expansion");

    juce::AudioFormatManager fm;
    fm.registerBasicFormats();
    std::vector<SamplePtr> added;

    for (int c = 0; c < numCategories; ++c)
    {
        auto dir = folder.getChildFile ("Sounds").getChildFile (categories[(size_t) c].key);
        auto files = dir.findChildFiles (juce::File::findFiles, false, "*.wav;*.flac;*.aif;*.aiff;*.mp3;*.ogg");
        files.sort();
        for (const auto& f : files)
        {
            auto name = f.getFileNameWithoutExtension();
            auto id = juce::String (categories[(size_t) c].key) + "/" + name;
            if (find (id) != nullptr) // same name as another sound: keep both
            {
                name << " [" << x.name << "]";
                id = juce::String (categories[(size_t) c].key) + "/" + name;
            }
            if (auto s = decode (fm, f.createInputStream(), id, name, c))
            {
                auto tagged = std::make_shared<SampleData> (*s);
                tagged->expansion = x.name;
                added.push_back (std::move (tagged));
            }
        }
    }
    x.numSounds = (int) added.size();

    auto kitFiles = folder.getChildFile ("Kits").findChildFiles (juce::File::findFiles, false, "*.kervpreset");
    kitFiles.sort();
    for (const auto& f : kitFiles)
        if (auto kit = juce::XmlDocument::parse (f))
            if (kit->hasTagName ("KERVPRESET"))
            {
                if (! kit->hasAttribute ("name"))
                    kit->setAttribute ("name", f.getFileNameWithoutExtension());
                kit->setAttribute ("expansion", x.name);
                x.kits.push_back (std::shared_ptr<const juce::XmlElement> (kit.release()));
            }

    const juce::ScopedLock sl (lock);
    samples.insert (samples.end(), added.begin(), added.end());
    installed.push_back (std::move (x));
    ++revision;
}

bool Library::importExpansion (const juce::File& kervx, juce::String& message)
{
    juce::ZipFile zip (kervx);
    if (zip.getNumEntries() == 0)
    {
        message = "This file is not a KERV expansion.";
        return false;
    }

    // expansion.xml can be at the top of the zip or inside one folder
    juce::String root;
    bool found = false;
    for (int i = 0; i < zip.getNumEntries() && ! found; ++i)
    {
        const auto path = zip.getEntry (i)->filename.replaceCharacter ('\\', '/');
        if (path == "expansion.xml" || (path.endsWith ("/expansion.xml") && path.upToLastOccurrenceOf ("/", false, false).indexOfChar ('/') < 0))
        {
            root = path.upToLastOccurrenceOf ("expansion.xml", false, false);
            found = true;
        }
    }
    if (! found)
    {
        message = "This file is not a KERV expansion (expansion.xml is missing).";
        return false;
    }

    auto temp = juce::File::getSpecialLocation (juce::File::tempDirectory).getChildFile ("KERV-import-" + juce::String (juce::Random::getSystemRandom().nextInt64()));
    temp.createDirectory();
    const auto result = zip.uncompressTo (temp, true);
    auto source = root.isEmpty() ? temp : temp.getChildFile (root.dropLastCharacters (1));
    if (result.failed() || ! source.getChildFile ("expansion.xml").existsAsFile())
    {
        temp.deleteRecursively();
        message = "Could not unpack the expansion: " + result.getErrorMessage();
        return false;
    }

    auto manifest = juce::XmlDocument::parse (source.getChildFile ("expansion.xml"));
    if (manifest == nullptr || ! manifest->hasTagName ("KERVEXPANSION"))
    {
        temp.deleteRecursively();
        message = "This file is not a KERV expansion.";
        return false;
    }
    const auto name = manifest->getStringAttribute ("name", kervx.getFileNameWithoutExtension()).trim();
    const auto folderName = juce::File::createLegalFileName (name);

    // installing the same expansion again replaces it (an update)
    removeExpansion (name);

    auto dest = expansionsFolder().getChildFile (folderName);
    dest.deleteRecursively();
    const bool moved = source.copyDirectoryTo (dest);
    temp.deleteRecursively();
    if (! moved)
    {
        message = "Could not copy the expansion to " + dest.getFullPathName();
        return false;
    }

    loadExpansion (dest);
    message = name;
    return true;
}

bool Library::removeExpansion (const juce::String& name)
{
    juce::File folder;
    {
        const juce::ScopedLock sl (lock);
        auto it = std::find_if (installed.begin(), installed.end(), [&] (const Expansion& x) { return x.name == name; });
        if (it == installed.end())
            return false;
        folder = it->folder;
        installed.erase (it);
        // pads that use these sounds keep them until the kit changes (shared pointers)
        samples.erase (std::remove_if (samples.begin(), samples.end(), [&] (const SamplePtr& s) { return s->expansion == name; }),
                       samples.end());
        ++revision;
    }
    folder.deleteRecursively();
    return true;
}
