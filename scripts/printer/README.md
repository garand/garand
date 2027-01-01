# 3D printer page

`/3d-printer` shows the current print. `bridge.ts` feeds it from a computer on the printer's network:

- **Status** comes from the printer over local MQTT and is sent to `/api/printer`. The bridge only reads; it never controls the printer.
- **Toolpaths** come from Bambu Studio's temporary folder on this computer, trimmed to the outer surfaces. Prints sent from a phone or another computer have no model. Keep Bambu Studio open until the bridge has logged that it found the toolpaths.
- **Camera** goes from the printer to a Cloudflare R2 bucket in short pieces of video, made with ffmpeg, while printing, and for five minutes after. Needs **LAN Only Liveview** turned on at the printer.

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
     "stream": {
       "service": "r2",
       "endpoint": "https://<account id>.r2.cloudflarestorage.com",
       "bucket": "garand-printer",
       "accessKeyId": "…",
       "secretAccessKey": "…",
       "publicUrl": "https://video.garand.me"
     }
   }
   ```

3. Run `pnpm printer:app`. It builds Shifu, a menu bar app that keeps the bridge running and opens at login, and puts it in `/Applications`. Then open it and allow it to find devices on the local network. Run the command again after changing the bridge, or after removing the version of Node it was built with.

Shifu reads the config above and writes its log to `~/Library/Logs/Shifu.log`. To run the bridge in a terminal instead, use `pnpm printer`. Without `stream` it runs without the camera.

The bucket needs a public domain, a CORS rule allowing `GET` from `https://garand.me`, and a token that can only read and write that bucket. Add a Cloudflare cache rule for that domain, and one for `/api/printer` on garand.me, that makes them eligible for cache and respects the origin's headers, or every viewer reaches the bucket and the site directly. A lifecycle rule that deletes files after a day clears anything left behind.

`{ "service": "site" }` keeps the video in the site's memory instead. That's for local work: garand.me is behind Cloudflare, whose terms don't allow serving video that way.

To send the camera through Twitch or YouTube instead, use `{ "service": "twitch", "channel": "username", "key": "stream key" }`, or `"youtube"` with the channel ID, which starts with `UC`.

The printer's certificates are saved next to the config on the first connection, and the bridge refuses to talk to anything else after that. If you replace the printer, or an update changes its certificate, delete the `printer-*.pem` files.

The print's name is public on the page, so name projects accordingly.

`demo.ts` plays a sliced file into a local copy of the site, no printer needed.
