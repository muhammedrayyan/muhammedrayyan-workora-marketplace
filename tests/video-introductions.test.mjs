import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { clockLabel, proposalVideoMarkup, proposalVideoPlayerMarkup, videoFileProblem, videoIntroEditorMarkup, videoIntroMode, videoIntroNote, videoType } from "../public/goworkora/features/jobs/video-intro.js";

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");
const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" })[char]);

test("video intro: the database keeps videos private, real and fixed once sent, and enforces 'required'", async () => {
  const sql = await read("supabase/migrations/20261202130000_video_introductions.sql");
  assert.match(sql, /check \(video_intro in \('off', 'welcome', 'required'\)\)/);
  assert.match(sql, /video_path like job_id::text \|\| '\/' \|\| freelancer_user_id::text \|\| '\/%'/, "videos live in the freelancer's folder for that task");
  assert.match(sql, /'proposal-videos', 'proposal-videos', false, 209715200/, "private bucket, 200 MB");
  assert.match(sql, /This client asks for a video introduction\. Record or upload one before you submit\./);
  assert.match(sql, /Upload the video before attaching it/);
  assert.match(sql, /The video can''t be changed after the proposal is submitted/);
  assert.match(sql, /proposal\.status <> 'draft'\s+and public\.can_manage_job\(proposal\.job_id\)/, "clients only see submitted proposals' videos");
  assert.match(sql, /if not public\.can_manage_job\(p_job_id\) then/);
});

test("video intro: modes, notes and file checks", () => {
  assert.equal(videoIntroMode({ video_intro: "required" }), "required");
  assert.equal(videoIntroMode({ video_intro: "bogus" }), "off");
  assert.equal(videoIntroMode(null), "off");
  assert.match(videoIntroNote("required"), /asks every applicant/);
  assert.match(videoIntroNote("welcome"), /welcomes/);
  assert.equal(videoIntroNote("off"), "");
  assert.equal(videoType("video/webm;codecs=vp9,opus"), "video/webm");
  assert.equal(videoType("video/x-matroska"), "");
  assert.equal(clockLabel(125), "2:05");
  assert.equal(videoFileProblem({ type: "video/mp4", size: 5e6 }, 60), "");
  assert.match(videoFileProblem({ type: "image/png", size: 10 }, 1), /MP4, MOV or WebM/);
  assert.match(videoFileProblem({ type: "video/mp4", size: 300 * 1024 * 1024 }, 60), /200 MB/);
  assert.match(videoFileProblem({ type: "video/mp4", size: 5e6 }, 200), /2 minutes/);
});

test("video intro: the editor, recorder and player markup", () => {
  assert.match(videoIntroEditorMarkup("required", esc), /<option value="required" selected>Required: no proposal without a video<\/option>/);
  const required = proposalVideoMarkup({ mode: "required", esc });
  assert.match(required, /pv-block is-required/);
  assert.match(required, /Video introduction · required/);
  assert.match(required, /id="pv-record"/);
  assert.match(required, /id="pv-file" accept="video\/mp4,video\/quicktime,video\/webm" hidden/);
  assert.match(proposalVideoMarkup({ mode: "off", esc }), /Optional: add a short video introduction/);
  assert.equal(proposalVideoPlayerMarkup({ video_path: null }, esc), "");
  const player = proposalVideoPlayerMarkup({ video_path: "job/user/\"x.webm", video_duration_seconds: 75 }, esc);
  assert.match(player, /data-proposal-video="job\/user\/&quot;x\.webm"/);
  assert.match(player, /1:15 · recorded for this task/);
});

test("video intro: wired into the task editor, proposal form, review and the media policy", async () => {
  const [experience, index] = await Promise.all([read("public/goworkora/features/jobs/experience.js"), read("public/goworkora/index.html")]);
  assert.match(experience, /rpc\('set_job_video_intro',\{p_job_id:id,p_mode:videoMode\}\)/);
  assert.match(experience, /proposalVideoMarkup\(\{mode:videoIntroMode\(job\)/);
  assert.match(experience, /if\(submit&&videoIntroMode\(job\)==='required'&&!video\?\.hasVideo\(\)\)/);
  assert.match(experience, /videoSaved=await video\?\.save\(\)/);
  assert.match(experience, /proposalVideoPlayerMarkup\(proposal,esc\)/);
  assert.match(experience, /loadProposalVideos\(supabase\)/);
  assert.match(index, /media-src 'self' blob: https:\/\/zjkoravrmiieclneepiy\.supabase\.co;/);
});
