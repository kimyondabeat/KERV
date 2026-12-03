KERV - KOMPA DRUM ENGINE  v1.0
by kimyondabeat
=================================================================

KERV is a Kompa drum instrument with 12 drum categories, 16 pads,
sound EXPANSIONS, Quick Mix (EQ, compressor, saturation),
LAYER, and 5 ready-made kits.

Formats:
  Windows 10 / 11 (64-bit) ... VST3 plugin + KERV app
  Mac (Apple Silicon M1/M2/M3 and Intel, macOS 10.13 or newer)
                           ... AU + VST3 plugin + KERV app

WHAT IS IN THIS PACKAGE
-----------------------
  README.txt                          this file
  Guides\KERV_Windows_Install_Guide.png   step-by-step pictures (Windows)
  Guides\KERV_Mac_Install_Guide.png       step-by-step pictures (Mac)
  Windows\KERV_v1.0_Setup_NoAdmin.exe     installer, no admin rights needed
  Windows\KERV_v1.0_Setup.exe             installer for all users (needs admin)
  Windows\KERV_Copy\KERV.vst3             the plugin, to copy by hand
  Windows\KERV_Copy\KERV app\KERV.exe     the app, to copy by hand
  Mac\KERV_v1.0_Mac.pkg                   Mac installer


=================================================================
WINDOWS
=================================================================
Choose ONE of the two options below.

OPTION 1 - NO-ADMIN INSTALLER  (the easiest way)
------------------------------------------------
1. Open the "Windows" folder and double-click
   KERV_v1.0_Setup_NoAdmin.exe
2. If you see "Windows protected your PC":
   click "More info", then "Run anyway".
   (This shows up because the installer is not signed by a company.)
3. Click Next > Install > Finish.

   KERV is installed in:
     VST3: C:\Users\YourName\AppData\Local\Programs\Common\VST3\KERV.vst3
     App:  Start menu and desktop shortcut "KERV"

4. Open your DAW and rescan your plugins.
   If your DAW does not find KERV, add this folder to its plugin folders:
     C:\Users\YourName\AppData\Local\Programs\Common\VST3
   FL Studio: Options > Manage plugins > add the folder
              > Find installed plugins.

   To uninstall: Windows Settings > Apps > KERV - Kompa Drum Engine.

   Note: KERV_v1.0_Setup.exe does the same thing but installs for all
   users in C:\Program Files\Common Files\VST3. It needs administrator
   rights. If it shows "The stub received bad data", use
   KERV_v1.0_Setup_NoAdmin.exe instead.

OPTION 2 - COPY KERV BY HAND  (if the installers don't work)
-----------------------------------------------------------
1. Open "Windows\KERV_Copy". Right-click the "KERV.vst3" folder > Copy.
2. Open File Explorer, paste this address in the address bar, press Enter:
     C:\Program Files\Common Files\VST3
   Right-click in an empty space > Paste.
   If Windows asks for permission, click Continue.

   If Windows refuses, paste it here instead (create the folders if they
   don't exist), then add that folder to your DAW's plugin folders:
     C:\Users\YourName\AppData\Local\Programs\Common\VST3

3. The KERV app (no DAW needed): copy the "KERV app" folder anywhere,
   for example Documents, and double-click KERV.exe.
4. Open your DAW, rescan your plugins, and load KERV as an instrument.

KERV works in any DAW that supports VST3 instruments:
FL Studio, Ableton Live, Studio One, Cubase, Reaper, Bitwig...


=================================================================
MAC
=================================================================
1. Open the "Mac" folder and double-click KERV_v1.0_Mac.pkg
2. macOS says the file was "Not Opened" because it is not notarized.
   This is normal. Click "Done" (do NOT move it to the Trash).
3. Open System Settings > Privacy & Security.
   Scroll down to "Security": you will see that KERV_v1.0_Mac.pkg was
   blocked. Click "Open Anyway" and enter your Mac password.
   (On older macOS: right-click the .pkg > Open > Open.)
4. The KERV installer opens: Continue > Install, enter your password,
   and wait until it finishes.

   KERV is installed in:
     AU:   /Library/Audio/Plug-Ins/Components/KERV.component
     VST3: /Library/Audio/Plug-Ins/VST3/KERV.vst3
     App:  /Applications/KERV.app

5. Open KERV in your DAW:
   Logic Pro / GarageBand: AU Instruments > kimyondabeat > KERV
     If KERV is not there: Logic Pro > Settings > Plug-in Manager
     > Reset & Rescan Selection.
   Ableton, FL Studio, Studio One...: rescan your VST3 plugins.


=================================================================
USING KERV
=================================================================
HOME
- KERV opens on HOME: your kit drawn like a real drum set.
- Click an instrument to play it.
  Right-click CYMBAL = open cymbal, right-click CONGA = conga 2.
- Click [+] (or double-click an instrument) to choose its sound.

EDITOR
- 12 categories: Conga, Cowbell, Crash, Cymbal, FX, Hihat, Kick, Percs,
  Rim, Clap, Snare, Tom. Each pad only takes sounds from its category.
- Library: click a sound to hear it, star your favorites, search by name,
  drag a sound onto its pad or double-click it.
- PADS: 16 pads with Volume and Pan. Pads 1 to 16 = notes C5 to D#6
  (MIDI 60 to 75; FL Studio calls 60 "C5", Ableton/Logic/Pro Tools "C3").
- SOUND CONTROLS: Pitch, Attack, Decay, Release.
  SOUND EFFECTS: Reverb, Delay, Filter. RESET puts them back to default.
- EXPANSIONS (bottom of the category list): add new sound banks.
  Buy an expansion on kimyondabeat.com, click Expansions, then IMPORT
  and choose the .kervx file you downloaded. Its sounds show up in the
  library (in their categories) and its kits in the KIT menu.
  Right-click an expansion to remove it. Files: Documents\KERV\Expansions.
- QUICK MIX: volume, pan, mute and solo for every pad, plus Channel FX
  for the selected pad: 3-band EQ, Compressor, Saturation.
- LAYER: stack a second sound on a pad, with Blend, Layer Pitch and Offset.

KITS
- 5 KERV kits: Classic Kompa, Modern Kompa, Afro Kompa, Zouk Love,
  kimyondabeat.
- NEW starts an empty kit, SAVE keeps yours (Documents\KERV\Kits),
  RANDOMIZE picks new sounds in each category.

SETTINGS
- Interface size (75% to 130%).
- Interface colour: KERV Purple, Black & Green, Grey & Orange,
  Cream & Cherry.


-----------------------------------------------------------------
KERV v1.0 (c) kimyondabeat. All rights reserved.
