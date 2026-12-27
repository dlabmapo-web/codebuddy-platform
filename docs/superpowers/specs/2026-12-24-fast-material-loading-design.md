# Fast material loading

24 December 2026 · Reviewed at `b26576a6` · Built on `fix/v2-issue`, not released

## 1. Goal

A student who opens any material sees the app respond at once, then the text, then pictures and PDF pages. Opening the same material again is faster than the first time.

| Action | Target |
| --- | --- |
| Any click on a material | Visible response within 0.1 s |
| Next | Content within about 0.7 s |
| First open, readable content for each material | Under 0.5 s |
| Interactive PDF reader on a cold open | Under 0.5 s |

Section 10 separates working controls from the time required to render the original PDF. All benchmarks use local servers.

## 2. What was slow

| Finding | Where |
| --- | --- |
| The PDF page asked for its link twice. Each answer carries a new signed link, so the reader could drop the first download and start again (1 of 6 measured opens). | `pdf-lesson.tsx` and `pdf-canvas.tsx` shared a query key, and the second treated the data as stale |
| The PDF file started downloading only after the reader's code had arrived and run. This cost more than the second request. | `pdf-reader.tsx` loads `pdf-canvas.tsx` on demand |
| The PDF link was requested only after the page's code ran in the browser. | `learn/documents/[materialId]/page.tsx` did not use `readLessonMedia` |
| An attached PDF was requested only after the PDF reader's code had arrived. | `pdf-reader.tsx` |
| Every private picture was downloaded by the API, sent as base64 in JSON (about 33% larger) and never cached. | `getExerciseImage`, `manual/choice-image`, explanation reads |
| Opening a Python problem started the 13 MB Python runtime (about 5.5 MB compressed) together with the editor, pictures and PDF, so all of them shared the connection. | `use-python-runner.ts` |
| No picture in a text appeared until all of them had arrived. | `rich-text-frame.tsx` |
| The lesson text appeared, disappeared for about 0.5 s and came back. The live-monitoring connection updated a provider above the page while the page's code was still downloading, and React then drops what the server drew. | `student-presence.tsx` |
| Nothing was prepared before a click, although the next material is known. | `use-material-navigation.ts` |
| After a click, the old page stayed still until the server had finished. | Every learner material route except coding problems had no `loading.tsx` |

A database round trip is about 1.5 ms from the Seoul server, so a larger server is not the first remedy.

## 3. What changed

### Pictures

For ordinary student text, the first HTML includes authenticated image addresses. The browser can start downloading pictures before hydration. Quiz options use the smaller set of tags allowed in choices. Unsupported imports and unsaved editor images keep their existing browser handling.

Concurrent requests for the same reader, session, role and material share a permission check. The API looks up only requested IDs present in the permitted text, in one statement. Once the check finishes, later requests check permissions again. This keeps a hidden material hidden even when image bytes remain in the API cache.

`GET /api/learn/lesson-images/{assetId}` on the web app returns the picture itself, as the signed-in user. It calls `GET /api/lesson-images` on the API, which applies the same rule as the text showing the picture:

| `kind` | Rule |
| --- | --- |
| `exercise` | Whoever may open the coding problem, if its description shows the picture |
| `manual` | Whoever may read that quiz, written, short-answer or Turtle text, including a submission's frozen text |
| `explanation` | Whoever may open the explanation, if its text shows the picture |

`staff=true` tries the learner rule and then the reviewer preview, as history and monitoring did before.

**Caching.** Replies carry `Cache-Control: private, max-age=600`, `Vary: Cookie` and an `ETag` from the stored SHA-256.

- For 10 minutes the browser uses its own copy. After that it asks again: access is checked, and an unchanged picture costs a `304` without a storage download.
- `Vary: Cookie` keeps one student's copy from being used for the next student on a shared computer.
- **Trade-off:** a student who loses access can still see pictures already in their own browser for up to 10 minutes. A new picture is always checked.

A picture that cannot be read shows its alt text in a neutral box, as before.

**Smaller copies.** The reader requests the first picture at high priority. For PNG and JPEG files over 500 KB the API tries a WebP copy bounded by the reading width of 1280 px for photos and 1920 px for PNG screenshots. Both retain up to 2560 px of height for tall diagrams. The conversion only replaces the response if it saves at least 20%. The stored file stays intact. GIF, SVG, animated PNG and failed conversions keep their original bytes. The API converts one picture at a time and keeps up to 32 MB of results in memory. The first reader after a restart pays for the conversion.

**Upload.** A PNG or JPEG over 500 KB is redrawn at most 2560 px wide as WebP (JPEG where WebP is not available), and kept only if it is smaller. GIF, SVG, WebP, AVIF and animated PNG files under 5 MB are not touched.

### PDF

- After validation, an isolated PDF.js process prepares up to three pages of an upload or converted slide deck. A page has a WebP of at most 32 KiB and, if available, positioned text for selection. Each text layer is limited to 240 spans and 16 KiB. The combined JSON output, including base64 images, is capped at 64 KiB. The original remains usable if preparation fails.
- The authorized document query reads the opening pages with the current asset. Observation sessions and readers starting beyond page one skip this initial display. A separate download request omits the images and text.
- The server sends the reader toolbar, prepared pages and selectable text in the lesson HTML. A small script enables zoom, fit, fullscreen and page changes before hydration. Download clicks wait for React to sign a fresh attachment link. Page changes outside the prepared range still need PDF.js.
- React adopts the student's page and zoom settings when it hydrates. Once PDF.js draws the current page from the original file, it replaces the prepared page. An active text selection delays the switch until the student clears it.
- Each opening uses a fresh access decision. The lesson, reader and canvas share that result. A download prepared by Next can supply the bytes only when the new read confirms the revision. A replayed page without a fresh server read asks the API again.
- A signed link lasts 5 minutes and is reused for the first 3. Reopening a PDF in that time can use the browser's copy. An older link is dropped, never tried first.
- The file starts downloading as soon as its link is known, while the reader's code is still on its way (`preload` in `pdf-reader.tsx`). On a direct page load the hint is in the HTML. Its options must match the reader's own request (CORS, no cookies), or the file is downloaded twice; the browser test counts downloads.
- An attached PDF starts its own server read once the exercise identifies it. The statement and editor can render while the PDF pane waits for its link. The API requires a visible link between the exercise and the PDF in the same course.

### Initial render

Production builds inline the Tailwind stylesheet through the experimental Next.js `inlineCss` setting. It affects the whole app. A direct visit starts displaying the streamed page sooner, at the cost of additional HTML and less stylesheet reuse on reload. Test after framework upgrades.

A lesson marks the server read as used when React commits the render. This lets an interrupted navigation retry the same server payload. Replaying a previously opened PDF still requires a new permission check. The code editor shows existing code as read-only text during startup. A shared live document retains its own loading UI.

### Python runtime

The runtime is only needed for Run. It now starts after the code editor, an attached PDF and the pictures have arrived, and at the latest 10 seconds after the page opens. Run stays on "Preparing…" until it is ready, as before.

### Loading ahead

When a student clicks Next while the PDF worker loads, the background task checks for an open reader before starting a transfer. Quiz and explanation pictures also finish before the next material starts loading. The optional video player loads when opened, and the Leave link no longer fetches the course in the background.

| Where the student is | What is downloaded early |
| --- | --- |
| Any material, once everything on screen has arrived | The material behind Next: its pictures, or its PDF up to 15 MB and the PDF reader |
| A course page | The code editor, the PDF reader and, for a Python course, the Python runtime, if the course uses them |

- It runs at low priority, one file at a time, and stops when the student leaves.
- It is off when the browser reports data saving or a 2G connection, in teacher preview and in the classroom view. Test questions are never loaded early.
- A view, attempt or progress is recorded only when the student opens the material.
- One PDF is kept, in the memory of that tab. The page must still be allowed to open the PDF, at the same revision, before the kept file is used.
- **Cost:** a student who never presses Next has downloaded one material they did not open. `GET /api/lesson-images/shown` adds one request per material opened, to learn which pictures the next one shows.

`pdf-ahead.ts` and `pdf-reader.tsx` import the reader under the same chunk name. Without it the two are packed differently, and opening a PDF waits for the difference.

### Text that stays on screen

`StudentPresenceProvider` wraps every student page, and its connection opens while the page's code is still downloading. A context value that changes at that moment makes React replace the server-drawn lesson with the loading screen until the code has arrived. The provider now hands out a store that never changes itself, and `useStudentPresence` follows it with `useSyncExternalStore`, so only the components that read the presence are drawn again. Any new provider above the learner pages that changes shortly after load needs the same care.

### Loading animation

- Every learner material route has a `loading.tsx` with the shape of its own page, a moving bar at the top and an icon for the material type.
- A PDF shows a page outline and the percentage downloaded.
- Each picture holds a shimmering placeholder until it arrives. The code editor shows shimmering code lines.
- All of it stops moving for a reader who asks their device for reduced motion. Screen readers hear one "Loading" message.

### Not changed

- Test problems still carry their pictures inside the attempt, so a picture cannot fail halfway through a test.
- Teacher monitoring, library review and the explanation editor keep their current picture reads.
- The old picture endpoints stay for browsers still running the previous release.

## 4. Later

1. Record click-to-content time per material type in production, without student data.
2. Add browser speed tests with a time limit per material type.
3. Keep a PDF in the browser between visits. Signed links change every few minutes, so this needs an address of our own, like the one for pictures.

## 5. Verification

Results are recorded in section 6 when the branch is tested. Required:

- Access: a reader who may not open the text gets no picture, for each `kind`; an unchanged picture answers `304` without a storage read.
- One PDF request and one load on first open.
- The next material is downloaded once, and no view is recorded before it is opened.
- Browser: pictures in a coding problem and an explanation, the PDF page, and the loading screens, in Chromium and WebKit.
- SQL statements for the explanation read do not grow.

## 6. Results

Measured on 24 December 2026 on a developer machine: production build, Chromium, a simulated 10 Mbps connection with 60 ms latency. Production itself has not been timed. "Before" is `b26576a6`.

| | Before | After |
| --- | --- | --- |
| **Next** to a problem with a 2 MB picture: picture | not measured | 0.1 to 0.2 s |
| **Next** to a PDF: first page | not measured | 0.2 to 0.7 s |
| First problem after the course page: code editor | not measured | 0.8 to 1.0 s |
| First problem after the course page: Run ready | not measured | 2.8 to 3.2 s |
| Problem opened directly, empty browser: text | not measured | 0.9 s |
| Problem opened directly, empty browser: 2 MB picture | 7.7 s* | 1.5 s (2.5 s for the first reader, who waits for the conversion) |
| Problem opened directly, empty browser: code editor | 6.0 s* | 2.9 s |
| Problem opened directly, empty browser: Run ready | 10.0 s* | 9.0 s |
| Problem with a 2 MB picture, opened again | 5.0 s | 0.25 to 0.45 s |
| PDF opened again | about 1.5 s† | 1.0 s |
| PDF link requests from the browser, per open | 2 | 0 |
| PDF downloads, per open | 1, sometimes 2 | 1 |
| Loading screen after a click on a prefetched link | None, except on coding problems | about 20 ms |

\* Median of five new browser profiles on this branch with only the Python runtime change taken out, and with a picture that cannot be made smaller.

† Timed with a check that looks a few times a second, so it can be up to 0.5 s too high. The "after" times are taken on the frame the content appears.

How to read these:

- The PDF test replaces the file download with a fixed 0.8 s wait, so about 0.2 s of the 1.0 s is Cove's own work. A larger PDF or a slower connection takes longer.
- The Next times assume the student stayed on the previous material until the early download had finished (8 seconds in the test). Pressing Next sooner falls back to the direct times.
- "Opened directly" is a link or a reload with an empty cache. The page code, editor and Python runtime are kept by the browser, so later problems download only their own text and pictures.
- On a direct open, React holds a page that is ready in under 0.3 s until 0.3 s have passed, so the loading screen does not flicker.

Browser tests: the material, picture, PDF, video, YouTube, language and explanation suites pass in Chromium on a production build. In WebKit the same suites, without the explanation one, pass on the development server, because WebKit refuses the production build's secure cookies on `http://127.0.0.1`. Three tests fail in the same place on `b26576a6`:

- `material-loading.spec.ts`, "Chrome translation DOM changes": only against a production build.
- `cross-material-presence.spec.ts`, "Split View keeps tutor selection": the student's pointer in the problem text does not reach the teacher.
- `all-material-monitoring.spec.ts`, "monitors live quiz": "Return to live" does not move the teacher's video to the student's position. The steps after it did not run.

Smaller copies of real pictures:

| Picture | Stored | Sent | Conversion, once |
| --- | --- | --- | --- |
| Photo saved as PNG, 2400 px | 5,571 KB | 142 KB | 0.7 s |
| Photo as JPEG, 4032 px | 1,979 KB | 162 KB | 0.8 s |
| Screenshot, 2560 px | 521 KB | 135 KB | 0.5 s |

The two photos have large smooth areas; a picture with more detail shrinks less.

Reproduce with `COVE_WEB_COURSES_PRODUCTION=1 COVE_LOADING_RESULTS=<path prefix> bash packages/api/scripts/test-material-loading.sh --project=chromium fast-material-loading`. The script's own picture is random noise, which cannot be made smaller; put a photo in its place to see the picture times above.

## 7. Follow-up on fix/v2-issue

A second comparison used three signed-in Chromium runs per case, a local production build, 10 Mbps download, 60 ms latency and temporary PostgreSQL and Redis. Both versions used the same files. The baseline here includes the first round of material-loading changes described above. The PDF fixture served a real 1,039,034-byte file instead of the fixed delay in section 6.

| First visible content on a direct open | Before this round | After this round |
| --- | ---: | ---: |
| Problem description | 624 ms | 624 ms |
| Problem image, 2.01 MB JPEG stored | 2,147 ms | 1,382 ms |
| Small problem image, 5.9 KB | 1,317 ms | 646 ms |
| First line in the code editor | 3,026 ms | 2,705 ms |
| Written response image | 2,007 ms | 1,346 ms |
| Quiz option text | 1,225 ms | 606 ms |
| Quiz option image | 2,658 ms | 1,368 ms |
| Standalone PDF, first page | 2,720 ms | 2,295 ms |
| Attached PDF, first page | 3,644 ms | 2,761 ms |

The standalone PDF still exceeded the two-second target. A prepared PDF opened in 561 ms from Next, compared with 512 ms before this round. The browser transferred the file once even on a quick click. Hiding or revising the PDF after prefetch took effect on the first click.

The Prisma query counter in `material-loading.integration.spec.ts` recorded 4 statements for the standalone PDF read and 3 for the attached read, down from 9 and 10. One or 20 simultaneous image requests took 4 statements for a problem or explanation and 7 for a written response. Twenty simultaneous requests previously took 80 or 140. These counts cover the file lookups in one concurrent batch. Requests arriving after the access check start a fresh batch.


## 8. First-page rollout

Apply `20261224110000_pdf_first_pages` and `20261224120000_pdf_opening_layout` before deploying the API. Include `public/pdf-opening-v1.js` with the web assets. The new table has row-level security and no anonymous or authenticated client grants. Keep the optional native canvas dependency of the existing API `pdfjs-dist` installation in the deployment image.

New uploads prepare the opening pages during storage upload. For existing files, including older image-only rows, use `pnpm --filter @cove/api db:backfill:pdf-pages` with database and storage credentials for the same environment. This command reads at most 100 eligible assets, verifies file sizes and checksums, and writes new or upgraded pages in bulk. It prints the continuation command for a full batch. Rerunning skips completed assets. An unavailable rendering falls back to the ordinary PDF viewer. The first page is removed during asset cleanup.

## 9. First visible content after rollout changes

Three fresh student browser contexts per case used the same local production build setup and 10 Mbps connection as section 7. The learner session was already signed in. The API stayed running between opens. These are medians in milliseconds, measured when the content first appeared in the viewport. Server rendering and the network both contribute to these figures. A visible placeholder never counts.

| Direct open | Previous | Current |
| --- | ---: | ---: |
| Problem description | 624 | 416 |
| Problem picture, 2.01 MB stored JPEG | 1,382 | 416 |
| Problem code, readable | 2,705 | 416 |
| PDF page one, readable | 2,295 | 417 |
| Attached PDF page one, readable | 2,761 | 414 |
| Written response field | 616 | 413 |
| Written response picture | 1,346 | 416 |
| Short answer field | 624 | 410 |
| Quiz options | 606 | 409 |
| Quiz option picture | 1,368 | 421 |
| Explanation paragraph | 624 | 411 |
| Explanation picture | 1,277 | 415 |
| Turtle instructions and code | 619 and 2,414 | 412 |
| Video player | 630 | 419 |
| Random noise image, 2.12 MB stored JPEG | 3,495 | 962 |

The first viewer canvas appeared at 2,223 ms for the standalone PDF and 2,697 ms for the attachment. The earlier visible page was a 24,914-byte WebP of the first page of the same 1,039,034-byte PDF. The first decoded video frame took 1,300 ms. The programming editor took 2,362 ms to show its first line and Python Run became available after 8,132 ms.

From the course, the problem picture appeared at 461 ms and PDF page one at 330 ms. Prepared Next showed PDF page one at 396 ms and its interactive canvas at 499 ms. A quick click showed the page at 385 ms and its canvas at 546 ms, up from 511 ms for the previous canvas. A full PDF reload also took longer to reach the canvas, 1,217 ms versus 1,100 ms. The new first-page render appeared at 417 ms on reload. The standalone, attached, quick and prepared paths each transferred the original PDF once per test. The checks for revised and hidden materials passed. The SQL counts in section 7 stayed unchanged.

## 10. Interactive PDF opening

20 of 20 cold opens reached the next animation frame after the requested actions in under 500 ms. The table shows milliseconds since navigation, with five fresh Chromium contexts per case. Each column gives the median except the slowest frame.

| Case | Page visible | Zoom changed | Text selected | Next frame | Slowest next frame | Original canvas |
|---|---:|---:|---:|---:|---:|---:|
| Single page, standalone | 429 | 437 | — | 439 | 450 | 2,280 |
| Single page, attached | 423 | 439 | — | 441 | 449 | 2,742 |
| Two pages, standalone | 436 | 447 | 447 | 452 | 477 | 2,269 |
| Two pages, attached | 423 | 444 | 444 | 448 | 462 | 2,732 |

The school connection profile used 10 Mbps down, 5 Mbps up and 60 ms latency. The browser started signed in at 1440 × 1000 with an empty cache. The local production build, API, storage fixture and disposable databases were already running. The single-page file is the same 1,039,034-byte image PDF used in section 9. The 1,039,460-byte variant adds selectable text and a second page.

A browser probe clicked Zoom In on the first visible, decoded page and checked that the displayed width grew. With the two-page file it also selected the expected text through the browser selection API, clicked Next and checked for the decoded second image and its text. The frame timing includes one more animation frame after these changes. Each test verified the page number and zoom after handoff. Every opening triggered one original transfer and zero duplicate browser requests for a signed URL.

PDF.js still needs the original to render at full resolution and reach any pages outside the prepared set. At 10 Mbps, receiving 1,039,034 bytes alone takes at least 831 ms. The original canvas time includes PDF.js startup and rendering. Production storage, weaker devices, large documents and network conditions can change these results.

In the prior build, page one was a static image until the original canvas rendered at a median of 2,223 ms standalone or 2,697 ms attached. In this build the toolbar can use the prepared pages before React hydrates. The full-resolution renderer still needs the original PDF. The deployment must include both migrations in section 8, the web asset and an opening layout for each existing file.

The status label shown while the lesson loads uses a system font. This keeps two font subsets off the critical path. The lesson still uses the normal web fonts. First-page WebPs for the two benchmark PDFs weighed 9,706 and 11,412 bytes respectively. The renderer tries 1120 pixels on the long edge, then uses 800 pixels if the first encoding exceeds 18 KiB. Each page remains bounded to 32 KiB.

The Playwright case in `e2e/specs/fast-material-loading.spec.ts` verifies text selection by mouse, zoom, toolbar and keyboard navigation. Chromium pauses both the app chunks and the signed file, then releases them to check the selection, page and zoom at handoff. WebKit waits for pending scripts before revealing streamed content. It checks the controls without the reader bundle, then uses a second navigation with normal scripts and a delayed file to check the handoff. The cold timing probe runs separately with normal resource loading.

## 11. Cold opens on 27 December 2026

The same connection profile and viewport as section 10 were used with a local production build and fresh signed-in Chromium contexts. The new one-page PDF was 1,059,089 bytes. The two-page variant was 1,059,515 bytes. Five opens per case gave these times in milliseconds from navigation.

| PDF | Page visible, median | Frame after actions, median | Slowest frame after actions | Full resolution, median |
| --- | ---: | ---: | ---: | ---: |
| Single page, standalone | 437 | 440 | 448 | 2,290 |
| Single page, attached | 428 | 431 | 438 | 2,762 |
| Two pages, standalone | 444 | 449 | 458 | 2,282 |
| Two pages, attached | 436 | 440 | 448 | 2,750 |

All 20 opens responded to zoom before hydration. The two-page tests also verified selection and moving to page two. Each open fetched the original once. At 10 Mbps, the original file alone takes at least 847 ms to transfer. The 500 ms result applies only to interactions on prepared pages.

For JPEGs of at least 1,500,000 bytes the API now tries a WebP copy at quality 56 and effort 1. The copy keeps the existing dimensions and filter. Fine details can soften. These images use an ETag ending in `-s3` so the browser replaces the previous copy on revalidation. Smaller JPEGs and PNGs eligible for conversion keep `-s2`.

The 2,060,305-byte test JPEG produced a 62,276-byte WebP, down from 204,300 bytes. The first request after server startup took 537 ms including conversion, down from 902 ms. The next two fresh browsers took 437 and 427 ms with the copy in server memory, down from 712 and 701 ms. Conversion can still push the first request past 500 ms.

Across three fresh contexts per type, the median time to visible problem text and code was 437 ms. Written response, short answer, quiz choices, explanation text, Turtle instructions and the video player had medians between 424 and 434 ms. The first decoded video frame took 1,393 ms. The first visible Monaco line took 2,432 ms for the problem and 2,375 ms for Turtle.

On disposable PostgreSQL the standalone and attached PDF reads stayed at four and three SQL statements respectively. Fetching one or twenty pictures cost four statements for problems, four for explanations and seven for manual materials.

## 12. Loading PDF.js during a direct visit

The server renders the engine's loading state so Next can include the PDF.js chunk hints in the HTML. Only the browser evaluates the library. The opening script starts a single module worker while the application loads. It sends no document data to the worker. The mounted reader adopts the worker once and supplies the authorized file through the existing React-PDF path. A failed startup falls back to PDF.js. Unclaimed workers expire after ten seconds and the reader closes an adopted worker when it unmounts.

The web prebuild and predev scripts copy the installed PDF.js worker to `public/pdfjs/<version>/pdf.worker.min.mjs`. Deploy that directory with the rest of the web public assets. This keeps the worker and the library versions aligned and avoids independent server and client asset hashes. A plain fetch preload transferred the worker twice in HTTPS tests.

For a dense cover that still exceeds 32 KiB at 800 pixels and WebP quality 62, the renderer tries quality 40 once at the same size. Fine detail can look softer until the canvas appears. Both size limits still apply. The original document stays unchanged. Existing PDFs without an opening layout can be retried using the backfill in section 8.

### Matched HTTPS test on 27 December

Both local production builds ran through Caddy with HTTP/2. Chromium used three fresh signed-in student contexts per case, 81 Mbps down, 5 Mbps up and 60 ms latency. Times in milliseconds are medians from navigation to the visible full-resolution canvas. The five- and eleven-page samples were local course documents. The one-page sample was the image PDF from section 11.

| PDF | Standalone before | Standalone after | Attached before | Attached after |
| --- | ---: | ---: | ---: | ---: |
| 1 page | 753 | 574 | 1,156 | 617 |
| 5 pages | 833 | 656 | 1,236 | 694 |
| 11 pages | 826 | 638 | 1,223 | 685 |

Including the two-page interaction test, all 24 opens showed a prepared page under 500 ms, with the slowest at 473 ms. Each open used one worker request and one original transfer. No full-resolution canvas met 500 ms at this latency. At 15 ms latency, the one-page standalone median was 457 ms and the five-page standalone median was 521 ms. Direct HTTP/1.1 and HTTPS have different connection behavior and are reported separately.
