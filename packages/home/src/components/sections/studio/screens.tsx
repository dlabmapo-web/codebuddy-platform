import { Screenshot } from "@/components/site/screenshot";
import type { MarketingT } from "@/i18n/types";

const teacher = ["roster", "collaboration", "requests", "history"] as const;

const views = {
  stage: ["workspace", "run", "ai", "grade", "c", "cpp"],
  classroom: [...teacher, "lead-history"],
  library: ["video", "theory", "quiz", "short", "written", "pdf"],
  teacher,
  turtle: ["turtle"],
} as const;

export function StudioScreens({
  t,
  layout,
  dark = false,
}: {
  t: MarketingT;
  layout: keyof typeof views;
  dark?: boolean;
}) {
  const group = layout === "classroom" ? "teacher" : layout;
  const role = group === "teacher" ? "teacher" : "student";
  const screens = views[layout].map((id) => ({
    id,
    file: id === "turtle" ? "public-turtle" : `${role}-${id}`,
    label: t(`tour.${id}.label`),
    description: id === "turtle" ? "" : t(`tour.${id}.description`),
    alt: t(`tour.${id}.alt`),
  }));

  return (
    <Screenshot
      layout={layout}
      initialDark={dark}
      screens={screens}
      labels={{
        group: t(`tour.${group}_label`),
        expand: t("tour.expand"),
        close: t("tour.close"),
        light: t("tour.light"),
        dark: t("tour.dark"),
        zoomIn: t("tour.zoom_in"),
        zoomOut: t("tour.zoom_out"),
        previous: t("tour.previous"),
        next: t("tour.next"),
      }}
    />
  );
}
