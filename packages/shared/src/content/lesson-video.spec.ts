import { describe, expect, it } from "vitest";
import { hasExplanationContent } from "./explanation.js";
import { meaningfulChoiceHtml } from "./multiple-choice.js";
import { statementText } from "./statement-text.js";
import { hasLessonVideo, lessonTextParts, lessonVideoHtml, lessonVideoIds, lessonVideos } from "./lesson-video.js";

const id = "0b58577b-f34b-4544-b94d-d2c433695e91";
const upload = lessonVideoHtml({ kind: "upload", assetId: id });
const youtube = lessonVideoHtml({ kind: "youtube", videoId: "M7lc1UVf-VE" });

describe("videos in a text", () => {
  it("splits a text at each video and keeps the text around it exactly", () => {
    expect(lessonTextParts(`<p>Before &amp; <img src="a>b"></p>${upload}<p>Middle<br>x</p>${youtube}<p>After</p>`)).toEqual([
      { kind: "html", html: '<p>Before &amp; <img src="a>b"></p>' },
      { kind: "upload", assetId: id },
      { kind: "html", html: "<p>Middle<br>x</p>" },
      { kind: "youtube", videoId: "M7lc1UVf-VE" },
      { kind: "html", html: "<p>After</p>" },
    ]);
  });
  it("returns a text without videos as one unchanged part", () => {
    expect(lessonTextParts("<p>a</p><div>b</div>")).toEqual([{ kind: "html", html: "<p>a</p><div>b</div>" }]);
    expect(lessonTextParts("")).toEqual([]);
  });
  it.each([
    ["a table cell", `<table><tbody><tr><td>${upload}</td></tr></tbody></table>`],
    ["a list", `<ul><li>${upload}</li></ul>`],
    ["a comment", `<!-- ${upload} -->`],
    ["a script", `<script>${upload}</script>`],
    ["a code example", `<pre><code>${upload.replaceAll("<", "&lt;").replaceAll(">", "&gt;")}</code></pre>`],
    ["an attribute", `<p title='${upload}'>x</p>`],
    ["a block with content", `<div data-lesson-video="${id}"><p>x</p></div>`],
    ["an invalid id", '<div data-lesson-video="../secret"></div>'],
    ["an invalid YouTube id", '<div data-lesson-youtube="javascript:1"></div>'],
    ["both sources", `<div data-lesson-video="${id}" data-lesson-youtube="M7lc1UVf-VE"></div>`],
    ["another element", `<span data-lesson-video="${id}"></span>`],
    ["an unclosed block", `<div data-lesson-video="${id}">`],
  ])("does not count a reference in %s", (_place, html) => {
    expect(lessonVideos(html)).toEqual([]);
    expect(hasLessonVideo(html)).toBe(false);
  });
  it("lists an uploaded video once across texts, in lower case", () => {
    expect(lessonVideoIds(upload + upload, null, upload.replace(id, id.toUpperCase()), youtube)).toEqual([id]);
  });
  it("counts as content, and reads as a marker", () => {
    expect(hasExplanationContent(upload)).toBe(true);
    expect(meaningfulChoiceHtml(youtube)).toBe(true);
    expect(hasExplanationContent("<div data-lesson-video=\"x\"></div>")).toBe(false);
    expect(statementText(`<p>Watch:</p>${upload}<p>Then code.</p>`)).toMatch(/Watch:\s+\[video\]\s+Then code\./);
  });
});
