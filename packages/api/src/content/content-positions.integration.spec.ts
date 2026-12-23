import { randomUUID } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "../generated/prisma/client.js";
import { rewritePositions } from "./content-positions.js";

const databaseUrl = process.env.COVE_INTEGRATION_DATABASE_URL;

describe.skipIf(!databaseUrl)("rewritePositions against PostgreSQL", () => {
  const createClient = () => new PrismaClient({
    adapter: new PrismaPg({ connectionString: databaseUrl! }),
    log: [{ emit: "event", level: "query" }],
  });
  let client: ReturnType<typeof createClient>;
  const statements: string[] = [];
  const organizationId = randomUUID();
  const academyId = randomUUID();
  const userId = randomUUID();

  beforeAll(async () => {
    client = createClient();
    client.$on("query", (event) => { statements.push(event.query); });
    await client.organization.create({ data: { id: organizationId, name: "Positions fixture", slug: `pos-${organizationId}` } });
    await client.academy.create({ data: { id: academyId, organizationId, name: "Positions fixture", slug: `pos-${academyId}`, status: "ACTIVE" } });
    await client.user.create({ data: { id: userId, authUserId: randomUUID(), status: "ACTIVE", displayName: "Positions fixture" } });
  });

  afterAll(async () => {
    await client.course.deleteMany({ where: { academyId } });
    await client.academy.delete({ where: { id: academyId } });
    await client.organization.delete({ where: { id: organizationId } });
    await client.user.delete({ where: { id: userId } });
    await client.$disconnect();
  });

  /** `size` siblings of each kind, in position order. */
  async function siblings(kind: "module" | "lecture" | "material", size: number): Promise<string[]> {
    const course = await client.course.create({ data: { academyId, createdByUserId: userId, title: "Positions" } });
    const rows = Array.from({ length: size }, (_, index) => ({
      id: randomUUID(), title: `Item ${index + 1}`, externalKey: randomUUID(), position: index + 1,
    }));
    if (kind === "module") {
      await client.courseModule.createMany({ data: rows.map((row) => ({ ...row, courseId: course.id })) });
      return rows.map((row) => row.id);
    }
    const parent = await client.courseModule.create({ data: { courseId: course.id, title: "Module", externalKey: randomUUID(), position: 1 } });
    if (kind === "lecture") {
      await client.lecture.createMany({ data: rows.map((row) => ({ ...row, courseModuleId: parent.id })) });
      return rows.map((row) => row.id);
    }
    const lecture = await client.lecture.create({ data: { courseModuleId: parent.id, title: "Lecture", externalKey: randomUUID(), position: 1 } });
    await client.material.createMany({ data: rows.map(({ id, title, position }) => ({ id, title, position, lectureId: lecture.id, type: "EXPLANATION" as const })) });
    return rows.map((row) => row.id);
  }

  async function order(kind: "module" | "lecture" | "material", ids: string[]) {
    const query = { where: { id: { in: ids } }, orderBy: { position: "asc" as const }, select: { id: true, position: true } };
    return kind === "module" ? client.courseModule.findMany(query)
      : kind === "lecture" ? client.lecture.findMany(query)
      : client.material.findMany(query);
  }

  it.each(["module", "lecture", "material"] as const)("reorders %ss in three statements, however many there are", async (kind) => {
    for (const size of [3, 30]) {
      const wanted = (await siblings(kind, size)).reverse();
      statements.length = 0;
      await client.$transaction((tx) => rewritePositions(tx, kind, wanted));
      const issued = statements.filter((sql) => !/^(BEGIN|COMMIT)/.test(sql));
      expect(issued, `${size} ${kind}s`).toHaveLength(3);
      expect(await order(kind, wanted)).toEqual(wanted.map((id, index) => ({ id, position: index + 1 })));
    }
  });

  it("changes nothing when one of the rows no longer exists", async () => {
    const ids = await siblings("material", 3);
    await expect(client.$transaction((tx) => rewritePositions(tx, "material", [ids[2], randomUUID(), ids[0]]))).rejects.toThrow(/Expected to position 3/);
    expect((await order("material", ids)).map((row) => row.id)).toEqual(ids);
  });
});
