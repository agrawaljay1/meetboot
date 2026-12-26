# Meet Scheduler Lite

Experimental single-meeting scheduler with a web dashboard, no paid meeting API, no model, and no database. Uses Playwright Chromium and a virtual PulseAudio microphone on Linux. Intended for authorized meetings with an identifiable bot; no capture, transcription or analysis is implemented. Host admission is required when Google Meet asks for it.

## Render deployment (experimental; not a reliable free Meet runner)

1. Extract the ZIP and upload the files to a new GitHub repository (including Dockerfile, render.yaml and hidden .gitignore). Keep it private if desired.
2. In Render choose New > Blueprint and connect the repository. The blueprint declares a free Docker web service and a generated ADMIN_TOKEN. Or create a Docker Web Service, Free, and generate ADMIN_TOKEN manually (at least 24 random characters). Do not paste it into GitHub.
3. Wait for the Docker build. Visit the Render URL. Copy the ADMIN_TOKEN from the Render environment settings into the dashboard Admin token field. Connect.
4. Set IST date, join/leave times, add messages and audio files, confirm meeting permission, then submit. Use a test meeting where the bot can join as an anonymous guest.
5. Optionally configure an ordinary uptime monitor on HTTPS://YOUR-SERVICE.onrender.com/health every 10 minutes (if available on the monitor plan). Health only returns {"ok":true}; it does not execute jobs or show whether a bot is in the meeting.

Important Render limits: free web services have 512 MB RAM and 0.1 CPU; Chromium may be killed for memory or be too slow. A monitor may prevent inactivity spin-down but doesn't prevent restarts, bandwidth caps, deployment resets or suspensions. Uploaded files and current schedule are temporary and will be lost on restart. The free allocation is 750 instance-hours per workspace/month. Google Meet sends/receives media; high outbound traffic may trigger provider limits. Don't rely on this free deployment for important meetings. Use a 2–4 vCPU, 4 GB+ RAM Ubuntu VPS (e.g. Azure for Students credits) if the browser cannot run. No guarantee of free 24/7 operation.

## On an Ubuntu VPS or Docker Desktop

Generate a secret (example: openssl rand -hex 32). Then run:

    docker build -t meet-scheduler .
    docker run --rm --name meet-scheduler --shm-size=512m -p 127.0.0.1:3000:10000 -e ADMIN_TOKEN=YOUR_RANDOM_SECRET meet-scheduler

Open http://localhost:3000. For remote VPS access, tunnel SSH or place behind an HTTPS reverse proxy. Keep admin token private. Avoid direct public HTTP. The container accepts one scheduled meeting at a time. No need for AWS, Redis or credentials for anonymous guest meetings. If Google Meet requires login, this starter intentionally fails rather than automating account login or bypassing admission. A dedicated approved account with a separately configured persistent browser profile would be needed for those meetings.

## Behavior

- Join at the scheduled time; wait up to 90 seconds for admission (shorter if meeting end approaches).
- Chat/audio actions delayed more than 60 seconds are skipped. A failed action is logged; no blind repeat.
- Audio is limited to 60 seconds per action or less near the leave time. Do not overlap actions; longer preceding actions can delay following actions.
- Bot starts muted and camera off; unmute only for a local clip. Incoming meeting output goes to a separate silent sink. Browser itself still participates in media communication.
- A cancel request attempts to close browser immediately. Max schedule length 16 hours; schedule up to seven days ahead.
- On restart jobs are not recovered. This protects against automatically replaying messages, but requires resubmitting. Status does not guarantee that chat was delivered remotely; it reports browser action completion.
- No recording, transcription, AI model, or meeting-content logging. This code does not guarantee Google's admission rules or stable UI selectors.

## Startup fix for Render port scan timeout

The Docker command is now directly `node server.js`, listening on `0.0.0.0` and Render's `PORT` (10000 in the blueprint). PulseAudio and Xvfb initialize only when a meeting begins, with startup timeouts and cleanup. Replace all files from this revision, commit, and redeploy. If the service has a custom Docker Command in Render, clear it or use `node server.js`. Look for `Listening on 0.0.0.0:10000` in logs. If the error says ADMIN_TOKEN is missing, check the existing environment variable (never commit it). Health demonstrates web availability only, not that the browser or microphone works.

## Test

    npm test

Tests use a mock bot to validate schedule ordering, failures and time handling. Real Google Meet UI and audio routing must be tested in a permitted meeting. If the UI changes, update bot.js locators. Browser and system dependencies are installed by Docker. The public health endpoint does not expose any schedule or credential.

## Sources

- https://render.com/docs/free
- https://render.com/docs/compute-plans
- https://render.com/articles/do-render-apps-sleep-or-have-cold-starts
- https://playwright.dev/docs/api/class-browsercontext
