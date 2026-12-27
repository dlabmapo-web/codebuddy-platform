import { HttpStatus } from "@nestjs/common";
import { randomBytes } from "node:crypto";
import sharp from "sharp";
import { describe, expect, it, vi } from "vitest";

import { AppException } from "../common/app-exception.js";
import { LessonImageController } from "./lesson-image.controller.js";
import { LessonImageService } from "./lesson-image.service.js";
import { PictureCache } from "./picture-cache.js";
import { smallerPicture } from "./smaller-picture.js";

const id = (n: number) => `${n}0000000-0000-4000-8000-000000000000`;
const academyId = id(1), materialId = id(2), assetId = id(3);
const refusal = () => new AppException("EXERCISE_NOT_AVAILABLE", HttpStatus.NOT_FOUND);

function setup() {
  const learn = { exerciseImageIds: vi.fn().mockResolvedValue([assetId]) };
  const manual = { shownImageIds: vi.fn().mockResolvedValue([assetId]) };
  const explanations = { shownImageIds: vi.fn().mockResolvedValue([assetId]) };
  const read = vi.fn().mockResolvedValue(Buffer.from("picture"));
  const assets = { imageFiles: vi.fn(async (ids: string[]) => new Map(ids.map(id => [id, {
    mimeType: "image/png", byteSize: 7, sha256: "abc", read,
  }]))) };
  const service = new LessonImageService(learn as never, manual as never, explanations as never, assets as never);
  const auth = { verifyAccessToken: vi.fn().mockResolvedValue({ authUserId: "u" }) };
  const controller = new LessonImageController(service, auth as never, { assert: vi.fn() } as never);
  const headers: Record<string, unknown> = {};
  const res = { status: vi.fn().mockReturnThis(), setHeader: vi.fn((name: string, value: unknown) => { headers[name] = value; return res; }), end: vi.fn() };
  const get = (query: Record<string, string>, known?: string) =>
    controller.read({ academyId, materialId, assetId, ...query }, "Bearer token", known, res as never);
  return { service, learn, manual, explanations, assets, read, controller, res, headers, get };
}

describe("lesson pictures", () => {
  it("applies the rule of the text that shows the picture", async () => {
    const it = setup();
    await it.get({ kind: "exercise" });
    expect(it.learn.exerciseImageIds).toHaveBeenCalledWith({ authUserId: "u" }, { academyId, materialId, preview: false });
    await it.get({ kind: "manual", classId: id(4), submissionId: id(5) });
    expect(it.manual.shownImageIds).toHaveBeenCalledWith({ authUserId: "u" }, { academyId, materialId, classId: id(4), submissionId: id(5), preview: false });
    await it.get({ kind: "explanation", preview: "true" });
    expect(it.explanations.shownImageIds).toHaveBeenCalledWith({ authUserId: "u" }, expect.objectContaining({ materialId, preview: true }));
    expect(it.res.end).toHaveBeenLastCalledWith(Buffer.from("picture"));
    expect(it.headers).toMatchObject({ "Content-Type": "image/png", ETag: '"abc"' });
  });

  it("reads nothing for a reader who may not see the text", async () => {
    const it = setup();
    it.learn.exerciseImageIds.mockRejectedValue(refusal());
    // A known tag is no way around the access check.
    await expect(it.get({ kind: "exercise" }, '"abc"')).rejects.toMatchObject({ status: 404 });
    expect(it.assets.imageFiles).not.toHaveBeenCalled();
    expect(it.res.end).not.toHaveBeenCalled();
  });

  it("answers an unchanged picture without a storage read", async () => {
    const it = setup();
    await it.get({ kind: "exercise" }, '"abc"');
    expect(it.learn.exerciseImageIds).toHaveBeenCalledTimes(1);
    expect(it.res.status).toHaveBeenCalledWith(304);
    expect(it.read).not.toHaveBeenCalled();
  });

  it("tries a reviewer's preview only for staff readers, and only after a refusal", async () => {
    const it = setup();
    it.learn.exerciseImageIds.mockRejectedValueOnce(refusal());
    await it.get({ kind: "exercise", staff: "true" });
    expect(it.learn.exerciseImageIds.mock.calls.map((call) => call[1].preview)).toEqual([false, true]);
    it.learn.exerciseImageIds.mockReset().mockRejectedValue(new Error("database"));
    await expect(it.get({ kind: "exercise", staff: "true" })).rejects.toThrow("database");
    expect(it.learn.exerciseImageIds).toHaveBeenCalledTimes(1);
  });

  it("refuses a missing session and a malformed request", async () => {
    const it = setup();
    await expect(it.controller.read({}, undefined, undefined, it.res as never)).rejects.toMatchObject({ status: 401 });
    await expect(it.get({ kind: "course" })).rejects.toMatchObject({ status: 400 });
  });

  it("downloads and converts a picture once for a class that opens it together", async () => {
    const it = setup();
    const photo = await sharp(randomBytes(1800 * 1200 * 3), { raw: { width: 1800, height: 1200, channels: 3 } }).jpeg({ quality: 95 }).toBuffer();
    it.read.mockResolvedValue(photo);
    it.assets.imageFiles.mockResolvedValue(new Map([[assetId, { mimeType: "image/jpeg", byteSize: photo.length, sha256: "abc", read: it.read }]]));
    await Promise.all([it.get({ kind: "exercise" }), it.get({ kind: "exercise" }), it.get({ kind: "exercise" })]);
    await it.get({ kind: "exercise" });
    expect(it.read).toHaveBeenCalledTimes(1);
    expect(it.learn.exerciseImageIds).toHaveBeenCalledTimes(2);
    expect(it.headers).toMatchObject({ "Content-Type": "image/webp", ETag: '"abc-s3"' });
    expect(Number(it.headers["Content-Length"])).toBeLessThan(photo.length * 0.8);
    // A copy of the original, kept from the previous release, is replaced.
    await it.get({ kind: "exercise" }, '"abc"');
    await it.get({ kind: "exercise" }, '"abc-s2"');
    expect(it.res.status).not.toHaveBeenCalled();
    await it.get({ kind: "exercise" }, '"abc-s3"');
    expect(it.res.status).toHaveBeenCalledWith(304);
  });

  it("keeps the browser copy of an unchanged PNG or smaller JPEG", async () => {
    const test = setup();
    test.assets.imageFiles.mockResolvedValueOnce(new Map([
      [assetId, { mimeType: "image/png", byteSize: 2_000_000, sha256: "abc", read: test.read }],
    ])).mockResolvedValueOnce(new Map([
      [assetId, { mimeType: "image/jpeg", byteSize: 900_000, sha256: "abc", read: test.read }],
    ]));
    await test.get({ kind: "exercise" }, '"abc-s2"');
    await test.get({ kind: "exercise" }, '"abc-s2"');
    expect(test.res.status).toHaveBeenCalledTimes(2);
    expect(test.read).not.toHaveBeenCalled();
  });

  it("batches only allowed pictures, then checks access again on the next request", async () => {
    const test = setup();
    test.learn.exerciseImageIds.mockResolvedValueOnce([assetId, id(4), id(6)]);
    const first = test.get({ kind: "exercise" });
    const second = test.get({ kind: "exercise", assetId: id(4) });
    const missing = test.get({ kind: "exercise", assetId: id(5) });
    await Promise.all([first, second, expect(missing).rejects.toMatchObject({ status: 404 })]);
    expect(test.learn.exerciseImageIds).toHaveBeenCalledTimes(1);
    expect(test.assets.imageFiles.mock.calls).toEqual([[[assetId, id(4)]]]);
    test.learn.exerciseImageIds.mockResolvedValueOnce([]);
    await expect(test.get({ kind: "exercise" }, '"abc"')).rejects.toMatchObject({ status: 404 });
    expect(test.assets.imageFiles).toHaveBeenCalledTimes(1);
  });

  it("separates concurrent readers, sessions, materials, classes, submissions and previews", async () => {
    const test = setup();
    const reader = { authUserId: "u", sessionId: "s" };
    const scope = { kind: "manual" as const, academyId, materialId };
    const get = (identity = reader, query: Parameters<typeof test.service.file>[1] = scope) =>
      test.service.file(identity as never, query, assetId);
    await Promise.all([
      get(), get({ ...reader, authUserId: "other" }), get({ ...reader, sessionId: "other" }),
      get(reader, { ...scope, materialId: id(4) }), get(reader, { ...scope, classId: id(5) }),
      get(reader, { ...scope, submissionId: id(6) }), get(reader, { ...scope, preview: "true" }),
    ]);
    expect(test.manual.shownImageIds).toHaveBeenCalledTimes(7);
  });

  it("does not keep a failed download", async () => {
    const it = setup();
    it.read.mockRejectedValueOnce(new Error("storage"));
    await expect(it.get({ kind: "exercise" })).rejects.toThrow("storage");
    await it.get({ kind: "exercise" });
    expect(it.res.end).toHaveBeenLastCalledWith(Buffer.from("picture"));
  });

  it("lists a learner's pictures by the same rules, never a preview", async () => {
    const it = setup();
    const shown = (query: Record<string, string>) => it.controller.shown({ academyId, materialId, ...query }, "Bearer token");
    expect(await shown({ kind: "exercise", preview: "true" })).toEqual({ ids: [assetId] });
    expect(it.learn.exerciseImageIds).toHaveBeenCalledWith({ authUserId: "u" }, { academyId, materialId, preview: false });
    await shown({ kind: "manual", classId: id(4), preview: "true" });
    expect(it.manual.shownImageIds).toHaveBeenCalledWith({ authUserId: "u" }, { academyId, materialId, classId: id(4), preview: false });
    await shown({ kind: "explanation" });
    expect(it.explanations.shownImageIds).toHaveBeenCalledWith({ authUserId: "u" }, expect.objectContaining({ preview: false }));
    it.learn.exerciseImageIds.mockRejectedValue(refusal());
    await expect(shown({ kind: "exercise" })).rejects.toMatchObject({ status: 404 });
    await expect(it.controller.shown({}, undefined)).rejects.toMatchObject({ status: 401 });
  });
});

describe("smaller copies", () => {
  it("fits a landscape photo to the widest reading pane", async () => {
    const photo = await sharp(randomBytes(2400 * 1200 * 3), { raw: { width: 2400, height: 1200, channels: 3 } }).jpeg({ quality: 93 }).toBuffer();
    const copy = await smallerPicture({ bytes: photo, mimeType: "image/jpeg" });
    expect(await sharp(copy.bytes).metadata()).toMatchObject({ width: 1280, height: 640, format: "webp" });
  });

  it("shrinks a large photo, turned the right way up, and leaves everything else alone", async () => {
    const photo = await sharp(randomBytes(3000 * 1000 * 3), { raw: { width: 3000, height: 1000, channels: 3 } }).withMetadata({ orientation: 6 }).jpeg({ quality: 90 }).toBuffer();
    const copy = await smallerPicture({ bytes: photo, mimeType: "image/jpeg" });
    expect(copy.mimeType).toBe("image/webp");
    expect(await sharp(copy.bytes).metadata()).toMatchObject({ height: 2560, width: 853 });

    const small = { bytes: Buffer.alloc(1000), mimeType: "image/png" };
    expect(await smallerPicture(small)).toBe(small);
    const drawing = { bytes: Buffer.alloc(900_000), mimeType: "image/gif" };
    expect(await smallerPicture(drawing)).toBe(drawing);
    const broken = { bytes: Buffer.alloc(900_000), mimeType: "image/png" };
    expect(await smallerPicture(broken)).toBe(broken);
    const still = await sharp(randomBytes(700 * 700 * 3), { raw: { width: 700, height: 700, channels: 3 } }).png().toBuffer();
    const at = still.indexOf("IDAT") - 4;
    const animated = { bytes: Buffer.concat([still.subarray(0, at), Buffer.from("\0\0\0\0acTL\0\0\0\0", "latin1"), still.subarray(at)]), mimeType: "image/png" };
    expect(await smallerPicture(animated)).toBe(animated);
  });

  it("keeps the most recently shown pictures within its limit", async () => {
    const cache = new PictureCache(25);
    const load = vi.fn(async () => ({ bytes: Buffer.alloc(10), mimeType: "image/png" }));
    for (const key of ["a", "b", "a", "c", "a", "b"]) await cache.get(key, load);
    // "b" was dropped for "c"; "a" stayed because it was shown again.
    expect(load).toHaveBeenCalledTimes(4);
  });
});
