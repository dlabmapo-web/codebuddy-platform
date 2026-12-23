// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import { HistoryWorkspace } from "./history-workspace";

const setup = vi.hoisted(() => {
  const pending = () => new Promise(() => undefined);
  return {
    search: "",
    replace: vi.fn(),
    push: vi.fn(),
    reads: {
      listStudentRoster: vi.fn(pending),
      listMaterialStudents: vi.fn(pending),
      getStudentSummary: vi.fn(pending),
      listStudentMaterials: vi.fn(pending),
      listAttempts: vi.fn(pending),
    },
  };
});
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (s: string) => s }),
}));
vi.mock("@/i18n", () => ({ useLocale: () => "en" }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/progress",
  useSearchParams: () => new URLSearchParams(setup.search),
  useRouter: () => ({ replace: setup.replace, push: setup.push }),
}));
vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a>,
}));
vi.mock("next/dynamic", () => ({
  default: () => () => <div data-testid="saved-review" />,
}));
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    auth: {
      getSession: () => Promise.resolve({ data: { session: { user: { id: "teacher" } } } }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => undefined } } }),
    },
  }),
}));
vi.mock("@/lib/orpc", () => ({ orpc: { studentWorkHistory: setup.reads } }));
vi.mock("@/components/studio/academy-route-provider", () => ({
  useAcademySlug: () => "academy",
}));
vi.mock("./history-materials", () => ({
  HistoryMaterialGroups: () => <p data-testid="results" />,
  HistoryMaterialTable: () => <p data-testid="lecture-work" />,
}));
vi.mock("./history-course-progress", () => ({ HistoryCourseProgress: () => null }));
vi.mock("./history-overview", () => ({ HistoryStudentOverview: () => null }));

const ids = {
  academy: "00000000-0000-4000-8000-000000000001",
  klass: "00000000-0000-4000-8000-000000000002",
  student: "00000000-0000-4000-8000-000000000003",
  material: "00000000-0000-4000-8000-000000000004",
  attempt: "00000000-0000-4000-8000-000000000005",
};
let root: ReturnType<typeof createRoot> | undefined;
afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  document.body.innerHTML = "";
  vi.clearAllMocks();
});
async function mount(search: string) {
  setup.search = search;
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  const client = new QueryClient();
  await act(async () => {
    root!.render(
      <QueryClientProvider client={client}>
        <HistoryWorkspace academyId={ids.academy} classId={ids.klass} standalone />
      </QueryClientProvider>,
    );
  });
  // The session resolves, then the content mounts and runs its effects.
  await act(async () => undefined);
  return host;
}

it("opens an old review bookmark on the student-work page without drawing or reading the review first", async () => {
  const host = await mount(`view=students&student=${ids.student}&reviewMaterial=${ids.material}&attempt=${ids.attempt}`);

  expect(setup.replace).toHaveBeenCalledTimes(1);
  const target = new URL(setup.replace.mock.calls[0]![0], "http://localhost");
  expect(target.pathname).toContain(`/students/${ids.student}/work/${ids.material}`);
  expect(target.searchParams.get("attempt")).toBe(ids.attempt);
  // Nothing a click could land on before the page is replaced, and no reads.
  expect(host.querySelector('[data-testid="student-history-workspace"]')).toBeNull();
  expect(host.querySelector('[data-testid="saved-review"]')).toBeNull();
  expect(host.querySelector('[role="status"]')?.textContent).toBe("history.loading");
  for (const read of Object.values(setup.reads)) expect(read).not.toHaveBeenCalled();
});

it("still shows the history workspace for a student without a bookmarked attempt", async () => {
  const host = await mount(`view=students&student=${ids.student}&reviewMaterial=${ids.material}`);

  expect(setup.replace).not.toHaveBeenCalled();
  expect(host.querySelector('[data-testid="student-history-workspace"]')).not.toBeNull();
  expect(setup.reads.listStudentRoster).toHaveBeenCalledTimes(1);
  expect(setup.reads.listAttempts).toHaveBeenCalledTimes(1);
});

const lecture = (n: number, module: number, completed: number) => ({
  id: `00000000-0000-4000-8000-00000000010${n}`, title: `Lecture ${n}`, courseId: "course",
  moduleId: `00000000-0000-4000-8000-00000000020${module}`, completed, eligible: 2,
});
const summary = {
  courses: [{ id: "course", title: "Python" }],
  modules: [1, 2].map((n) => ({ id: `00000000-0000-4000-8000-00000000020${n}`, title: `Module ${n}`, courseId: "course" })),
  lectures: [lecture(1, 1, 2), lecture(2, 1, 1), lecture(3, 2, 0)],
};
const rows = { rows: [{ materialId: ids.material }], pagination: { page: 1, pageCount: 1, totalCount: 1, pageSize: 20 } };
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)); });
const outline = (host: HTMLElement) =>
  [...host.querySelectorAll('[data-testid="history-outline"] button')].map((row) => `${row.textContent} ${row.getAttribute("aria-expanded")}`);

it("starts as closed modules with their progress and reads no work", async () => {
  setup.reads.getStudentSummary.mockResolvedValueOnce(summary);
  const host = await mount(`view=students&student=${ids.student}`);
  await settle();
  expect(outline(host)).toEqual(["Module 13 / 4 false", "Module 20 / 2 false"]);
  expect(setup.reads.listStudentMaterials).not.toHaveBeenCalled();
});

it("reads and shows only the lecture named in the address, inside its module", async () => {
  setup.reads.getStudentSummary.mockResolvedValueOnce(summary);
  setup.reads.listStudentMaterials.mockResolvedValueOnce(rows);
  const host = await mount(`view=students&student=${ids.student}&lecture=${summary.lectures[1]!.id}`);
  await settle();
  expect(outline(host)).toEqual(["Module 13 / 4 true", "Lecture 12 / 2 false", "Lecture 21 / 2 true", "Module 20 / 2 false"]);
  expect(host.querySelectorAll('[data-testid="lecture-work"]')).toHaveLength(1);
  expect(setup.reads.listStudentMaterials).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ lectureId: summary.lectures[1]!.id }));
});

it("searches the whole course even while a lecture is open", async () => {
  setup.reads.getStudentSummary.mockResolvedValueOnce(summary);
  setup.reads.listStudentMaterials.mockResolvedValueOnce(rows);
  const host = await mount(`view=students&student=${ids.student}&lecture=${summary.lectures[1]!.id}&q=loop`);
  await settle();
  expect(host.querySelector('[data-testid="results"]')).not.toBeNull();
  expect(host.querySelector('[data-testid="history-outline"]')).toBeNull();
  const read = setup.reads.listStudentMaterials.mock.calls[0] as unknown as [{ q: string; lectureId?: string }];
  expect(read[0].q).toBe("loop");
  expect(read[0].lectureId).toBeUndefined();
});
