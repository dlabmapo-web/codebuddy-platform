import { describe, expect, it } from "vitest";
import { parseYouTubeVideoId, saveYouTubeVideoSchema } from "./video.js";

const id = "M7lc1UVf-VE";
describe("YouTube video sources", () => {
  it.each([
    ` https://www.youtube.com/watch?v=${id}&list=playlist&t=42s `,
    `https://m.youtube.com/watch?t=9&v=${id}`,
    `https://youtube.com/embed/${id}`,
    `https://youtube.com/shorts/${id}`,
    `https://youtube.com/live/${id}`,
    `https://youtu.be/${id}?si=tracking`,
    `https://www.youtube-nocookie.com/embed/${id}?autoplay=1`,
  ])("normalizes %s", (url) => expect(parseYouTubeVideoId(url)).toBe(id));

  it.each([
    `http://www.youtube.com/watch?v=${id}`,
    `https://youtube.com.invalid/watch?v=${id}`,
    `https://user@youtube.com/watch?v=${id}`,
    `https://youtube.com:443/watch?v=${id}`,
    `https://youtube.com/embed/${id}/extra`,
    `https://youtube.com/x/../embed/${id}`,
    `https://youtube.com/watch?v=${id}&%76=${id}`,
    `https://youtube.com/embed/${id}?v=${id}`,
    `https://youtube.com/playlist?list=playlist`,
    `https://youtube.com/@${id}`,
    `https://youtube.com/watch?v=abcd`,
    `<iframe src="https://youtube.com/embed/${id}"></iframe>`,
  ])("rejects %s", (url) => expect(parseYouTubeVideoId(url)).toBeNull());

  it("does not admit uploaded-video controls in the YouTube write contract", () => {
    const uuid = "00000000-0000-4000-8000-000000000001";
    const row = { academyId: uuid, courseId: uuid, lectureId: uuid, requestKey: uuid, title: "Lesson", source: "YOUTUBE", url: `https://youtu.be/${id}` };
    expect(saveYouTubeVideoSchema.parse(row)).toMatchObject({ placement: "MAIN", revision: 1 });
    expect(saveYouTubeVideoSchema.safeParse({ ...row, assetId: uuid, includeInScore: true }).success).toBe(false);
  });
});
