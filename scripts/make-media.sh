#!/bin/sh
# Two-minute test clip with a visible clock, as MP4 and as HLS.
set -e
cd "$(dirname "$0")/../fixtures"
mkdir -p media
cd media
ffmpeg -v error -y -f lavfi -i "testsrc2=size=1280x720:rate=24:duration=120" \
  -f lavfi -i "sine=frequency=330:duration=120" \
  -c:v libx264 -preset ultrafast -crf 32 -pix_fmt yuv420p -g 48 -c:a aac -b:a 64k \
  -movflags +faststart clip.mp4
ffmpeg -v error -y -i clip.mp4 -c copy -hls_time 4 -hls_playlist_type vod \
  -hls_segment_filename "seg%03d.ts" clip.m3u8
# What a page plays from a blob, and a stream that belongs to another, shorter video.
ffmpeg -v error -y -i clip.mp4 -vf scale=320:180 -c:v libx264 -preset ultrafast -crf 34 -c:a copy -movflags +faststart small.mp4
{ head -11 clip.m3u8; echo "#EXT-X-ENDLIST"; } >other.m3u8
# A stream that breaks off after 12 seconds, and the same film as DASH.
sed -E 's/^seg(0[0-3][3-9]|0[1-3][0-2])/gone\1/' clip.m3u8 >broken.m3u8
ffmpeg -v error -y -i small.mp4 -c copy -f dash -seg_duration 8 -init_seg_name 'dash-init$RepresentationID$.m4s' \
  -media_seg_name 'dash-$RepresentationID$-$Number$.m4s' film.mpd
for i in 0 1; do ffmpeg -v error -y -ss $((i * 40 + 5)) -i clip.mp4 -frames:v 1 -vf scale=320:180 "poster$i.jpg"; done
ls -la clip.mp4 clip.m3u8 small.mp4 other.m3u8 poster*.jpg
