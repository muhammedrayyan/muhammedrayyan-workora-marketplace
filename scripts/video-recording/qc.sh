#!/bin/sh
# usage: qc.sh slug [w]  -> qc/<slug>-grid.png with 6 frames
F=${FFMPEG_PATH:-ffmpeg}
D=${RECORDING_DIR:-${TMPDIR:-/tmp}/goworkora-recording}
S=$1; W=${2:-800}
dur=$(node -e "console.log(require('$D/out/$S.info.json').duration_s)")
i=0
for f in 0.03 0.2 0.4 0.6 0.8 0.98; do
  t=$(node -e "console.log(($dur*$f).toFixed(2))")
  $F -loglevel error -y -ss $t -i $D/out/$S.mp4 -frames:v 1 -vf scale=$W:-2 $D/qc/$S-$i.png; i=$((i+1))
done
$F -loglevel error -y -i $D/qc/$S-0.png -i $D/qc/$S-1.png -i $D/qc/$S-2.png -i $D/qc/$S-3.png -i $D/qc/$S-4.png -i $D/qc/$S-5.png -filter_complex "[0][1][2][3][4][5]xstack=inputs=6:layout=0_0|w0_0|0_h0|w0_h0|0_h0+h0|w0_h0+h0" $D/qc/$S-grid.png
