#!/bin/sh
set -eu
export XDG_RUNTIME_DIR=/tmp/meet-runtime
mkdir -p "$XDG_RUNTIME_DIR"
chmod 700 "$XDG_RUNTIME_DIR"
pulseaudio --start --exit-idle-time=-1
pactl load-module module-null-sink sink_name=meet_feed >/dev/null
pactl load-module module-remap-source master=meet_feed.monitor source_name=meet_mic >/dev/null
pactl load-module module-null-sink sink_name=meet_speaker >/dev/null
pactl set-default-source meet_mic
pactl set-default-sink meet_speaker
export PULSE_SOURCE=meet_mic
export PULSE_SINK=meet_speaker
exec xvfb-run -a -s '-screen 0 1024x768x24' node server.js
