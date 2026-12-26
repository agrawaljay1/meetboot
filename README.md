# Meet Scheduler Lite v5

One guest bot, one schedule at a time. Join, send the supplied text, play local MP3/WAV clips through a virtual microphone, and leave. No AI, recording, transcription, screen capture, or analysis. The browser participates in Meet and can receive media. Its speaker goes to a separate silent sink.

## Update your existing deployment

1. Wait for any active schedule to finish. Restarting or deploying clears the current job and uploaded files.
2. Replace **bot.js**, **index.html** and **server.js** at the root of the existing repository, in **one commit**. No new environment variables, token or Blueprint are required. If starting with the whole package, extract it first. Do not upload the ZIP itself to the repository.
3. Deploy that commit and refresh the dashboard. Check for **Dashboard v5 · Server v5**. The public endpoint /health should return {"ok":true,"build":"v5"}. This confirms the version of the running service, not meeting access.
4. Connect with the existing admin token. Enter a valid Meet link and the bot name (up to 60 characters). Only use meetings whose organizer has authorized this bot. Confirm permission.
5. Choose **Test guest access**. It checks the guest screen immediately. If your real job includes audio, add an audio row before testing to use the same microphone setting. The test does not upload the clip, send messages or click the final Join button. It uses the same service slot as a meeting. Wait for the test to finish before scheduling a job.
6. **TEST READY** means a Join control was enabled and actionable. It does not mean admission, successful chat delivery, or working audio. On failure, refer to the last TEST lines. Avoid sharing your token, meeting code or private content.
7. Set the **Date**, **Hour** (00–23) and **Minute** (00–59) for every row in IST. For a quick test, set Join five minutes in the future, a message three minutes after Join, a short clip five minutes after Join, and Leave eight minutes after Join. Click **Schedule meeting**. Admit the identified bot if the host is asked.
8. Changing dates or times on the form does not edit a submitted schedule. Cancel and resubmit to make changes.

## What v5 checks

The public guest form may first display a media prompt. When available, chat-only jobs select Continue without microphone and camera. Audio jobs request the virtual microphone. The camera is not granted. When present, power off active media controls before Continue as guest. Fill Enter your name, wait for an enabled action such as Join now or Ask to join, then submit once on a real schedule. The visible text "Join now" can have the accessible name "Join now without microphone & camera". Scheduled admission is confirmed via the leave control. No log-in, verification or host controls are bypassed.

The guest test and scheduled join log fixed stages and standard messages. No screenshots are taken. A generic absence of controls is not treated as a denial. The reasons are diagnostic signals and do not always identify the root cause.

| Log | What to check |
| --- | --- |
| GETTING_READY / NO_CONTROLS | The guest form has not appeared. Review the last screen flags, page counts, failed scripts and Render resource logs. |
| GUEST_STALLED / NO_SUBMIT | A step after guest selection or name entry did not finish. Check the last stage and the guest name length. |
| LOGIN / SIGN_IN_SCREEN / VERIFY | Sign-in or human verification may be required. The unattended guest bot cannot complete this flow. |
| DENIED / ENDED / BAD_CODE | Meet showed refusal, end of call or code error. Check the host's access rules and current meeting link. |
| ADMISSION | Join was clicked but admission was not confirmed before timeout. |
| MEDIA / START / CLOSED | Check the latest Render logs for PulseAudio, Xvfb, Chromium or memory issues. |
| MIC / CAMERA / FAILED_CLICK | A media or UI control was unavailable or ambiguous. |
| HTTP / NAVIGATION / NETWORK | Check the status, provider connectivity and whether Meet finished loading. |

## Limits and privacy

- 16 hours is the app's maximum per schedule. Service availability and Meet duration are not guaranteed. The schedule can start up to seven days ahead. Leave must be later than Join, use the next date when crossing midnight.
- One job and 50 total actions including Join and Leave. Use distinct times. Actions more than 60 seconds late are skipped. Allow time for the host to admit the bot. Audio is limited to 8 MiB total and up to 60 seconds per clip. Check actual delivery in your own test meeting.
- This project uses a temporary job directory and in-memory state. Schedules do not survive redeploys, inactivity spin-down or process failure. Free hosting can be too resource-constrained for Chromium. An HTTP monitor does not guarantee browser reliability.
- Never share ADMIN_TOKEN, commit real credentials, or put tokens in a URL. Use HTTPS outside localhost. The protected dashboard retains the most recent job's metadata and activity while the process runs. Uploaded audio is removed after job cleanup.
- The server starts before PulseAudio or Xvfb. /health only checks the web service. Test guest access uses the actual deployment; the test may take a couple of minutes on slower hardware.

## New deployment

Unzip into a repository. Use the included render.yaml Blueprint or Docker Web Service with ADMIN_TOKEN (a random secret at least 24 characters). Docker starts node server.js. Keep an existing token unchanged during updates.

For Docker Desktop or an Ubuntu machine with Docker, from the project folder on a POSIX shell:

    export ADMIN_TOKEN="$(openssl rand -hex 32)"
    docker build -t meet-scheduler-lite .
    docker run --rm --shm-size=512m -p 127.0.0.1:3000:10000 -e ADMIN_TOKEN meet-scheduler-lite

Use the generated secret from your shell privately at http://localhost:3000. The browser and virtual audio dependencies are installed by the Dockerfile. Running node server.js without those dependencies only tests the HTTP dashboard.

## Development checks

Run npm test on Node 22. These tests use synthetic controls, a mock scheduler and a minimal DOM for time-field logic. They make no external meeting requests. A live pre-join check verified the guest button, name textbox and the extended accessible name of the enabled Join button. Joining and audio playback on your Render instance still require a test on that deployment.
