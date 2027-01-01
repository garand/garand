# 3D printer page

`/3d-printer` shows the current print. `bridge.ts` feeds it from a computer on the printer's network:

- **Status** comes from the printer over local MQTT and is sent to `/api/printer`. The bridge only reads; it never controls the printer.
- **Toolpaths** come from Bambu Studio's temporary folder on this computer, trimmed to the outer surfaces. Prints sent from a phone or another computer have no model. Keep Bambu Studio open until the bridge has logged that it found the toolpaths.
- **Camera** goes from the printer to YouTube with ffmpeg while printing, and for five minutes after. Needs **LAN Only Liveview** turned on at the printer.

The site keeps all of this in memory, so it has to run as a single instance.

## Setup

1. Set `PRINTER_TOKEN` on the site to a long random string.
2. Create `~/.config/garand-printer/config.json`, readable only by you (`chmod 600`):

   ```json
   {
     "printerHost": "192.168.x.x",
     "accessCode": "from the printer's network settings",
     "site": "https://garand.me",
     "token": "same as PRINTER_TOKEN",
     "youtubeKey": "stream key from YouTube Studio",
     "youtubeChannel": "channel ID, starting with UC"
   }
   ```

3. Run `pnpm printer`. Without the two YouTube settings it runs without the camera.

The print's name is public on the page, so name projects accordingly.

`demo.ts` plays a sliced file into a local copy of the site, no printer needed.
