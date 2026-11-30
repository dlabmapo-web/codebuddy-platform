import { Injectable, HttpStatus } from "@nestjs/common";
import { createHash } from "node:crypto";
import type { SupabaseIdentity } from "../auth/auth.types.js";
import { AcademyAccessService } from "../authorization/academy-access.service.js";
import { PlatformAccessService } from "../authorization/platform-access.service.js";
import { AuditService } from "../academies/audit.service.js";
import { AppException } from "../common/app-exception.js";
import { PrismaService } from "../database/prisma.service.js";
import { Prisma } from "../generated/prisma/client.js";
import { copyKeyMap, projectNodes } from "./catalog.js";
import { canonicalJson } from "./canonical.js";
import { hashUnits, storedReleaseView } from "./nodes.js";
import { readCourseProjection } from "./projection.js";
import { readValues } from "./values.js";
import { LibrarySyncJobService } from "./sync-job.service.js";
import type { LibrarySyncRunStatus } from "@cove/shared";

type Tx = Prisma.TransactionClient;
const deny = () =>
  new AppException("CONTENT_EDIT_CONFLICT", HttpStatus.CONFLICT);
type Pair = { nodeKey: string; localId: string };
type Inspection = Awaited<ReturnType<LegacyLibraryLinkService["inspect"]>>;

function receiptKey(payload: unknown) {
  const requestHash = createHash("sha256")
    .update(canonicalJson(payload))
    .digest("hex");
  const requestKey = `${requestHash.slice(0, 8)}-${requestHash.slice(8, 12)}-${requestHash.slice(12, 16)}-${requestHash.slice(16, 20)}-${requestHash.slice(20, 32)}`;
  return { requestHash, requestKey };
}

/** Legacy identity is separate from historical base. Historical audit absence is never used as proof. */
@Injectable()
export class LegacyLibraryLinkService {
  constructor(
    private readonly db: PrismaService,
    private readonly platform: PlatformAccessService,
    private readonly access: AcademyAccessService,
    private readonly audit: AuditService,
    private readonly jobs: LibrarySyncJobService,
  ) {}

  async report(identity: SupabaseIdentity, input: { courseId: string }) {
    await this.platform.requirePermission(
      identity.authUserId,
      "platform.library.read",
    );
    const rows = await this.db.$queryRaw<
      Array<{
        courseId: string;
        academyId: string;
        academyName: string;
        title: string;
        revision: number;
        copiedRevision: number | null;
        academySlug: string;
        customized: boolean;
        published: number;
        processed: number;
        status: LibrarySyncRunStatus | null;
        unmatched: number;
        reviews: number;
        linked: boolean;
        releaseId: string | null;
      }>
    >`
      SELECT cp.id AS "courseId", cp.academy_id AS "academyId", a.name AS "academyName", a.slug AS "academySlug",
        cp.title, cp.content_revision AS revision,
        CASE WHEN s.course_id IS NULL THEN cp.source_content_revision ELSE origin.revision END AS "copiedRevision",
        CASE WHEN s.course_id IS NULL THEN coalesce(cp.content_revision > cp.baseline_revision,false)
          ELSE s.divergent_unit_count > 0 OR coalesce(cp.content_revision > s.last_synced_content_revision, false)
            OR (s.applied_release_number=0 AND coalesce(cp.content_revision > cp.baseline_revision,false)) END AS customized,
        s.course_id IS NOT NULL AS linked, r.id AS "releaseId", coalesce(r.number,0) AS published,
        coalesce(s.applied_release_number,0) AS processed,
        CASE WHEN s.paused_at IS NOT NULL THEN 'PAUSED'
          WHEN EXISTS (SELECT 1 FROM library_sync_jobs j WHERE j.copy_course_id=cp.id AND j.status='RUNNING') THEN 'RUNNING'
          ELSE s.status::text END AS status, coalesce(s.open_conflict_count,0) AS reviews,
        (SELECT count(*)::int FROM library_sync_links k JOIN library_release_nodes n
          ON n.release_id=r.id AND n.node_key=k.node_key WHERE k.copy_course_id=s.course_id AND k.meta->>'legacyUnmatched'='true') AS unmatched
      FROM courses m JOIN academies lib ON lib.id=m.academy_id AND lib.kind='LIBRARY'
      JOIN courses cp ON cp.source_course_id=m.id JOIN academies a ON a.id=cp.academy_id AND a.organization_id=lib.organization_id AND a.kind='ACADEMY'
      LEFT JOIN course_sync_states s ON s.course_id=cp.id AND s.library_course_id=m.id
      LEFT JOIN LATERAL (SELECT id,number FROM library_releases WHERE library_course_id=m.id ORDER BY number DESC LIMIT 1) r ON true
      LEFT JOIN LATERAL (SELECT (log.after->>'sourceContentRevision')::int AS revision FROM audit_logs log
        WHERE log.academy_id=cp.academy_id AND log.target_type='Course' AND log.target_id=cp.id::text
          AND log.action IN ('content.course.adopted_from_library','content.library_sync.legacy_linked')
          AND jsonb_typeof(log.after->'sourceContentRevision')='number'
        ORDER BY log.created_at,log.id LIMIT 1) origin ON s.course_id IS NOT NULL
      WHERE m.id=${input.courseId}::uuid ORDER BY a.name,cp.id`;
    return { copies: rows };
  }

  async preview(identity: SupabaseIdentity, input: { copyCourseId: string }) {
    await this.platform.requirePermission(
      identity.authUserId,
      "platform.library.manage",
    );
    const { report, titles } = await this.db.$transaction(
      (tx) => this.inspect(tx, input.copyCourseId),
      { timeout: 60_000 },
    );
    return {
      ...titles,
      hash: report.hash,
      releaseId: report.releaseId,
      releaseNumber: report.releaseNumber,
      nodeCount: report.nodes.length,
    };
  }

  /** Read-only, academy-scoped candidate content. Platform reports above never return these values. */
  async unmatched(
    identity: SupabaseIdentity,
    input: { academyId: string; courseId: string },
  ) {
    await this.access.requirePermission(
      identity.authUserId,
      input.academyId,
      "curriculum.review",
    );
    return this.db.$transaction(
      async (tx) =>
        (await this.inspect(tx, input.courseId, input.academyId)).report,
      { timeout: 60_000 },
    );
  }

  /** One copy is one atomic migration work unit; callers never loop SQL over its nodes. */
  async link(
    identity: SupabaseIdentity,
    input: { courseId: string; copyCourseId: string; expectedHash: string },
  ) {
    const actor = await this.platform.requirePermission(
      identity.authUserId,
      "platform.library.manage",
    );
    await this.db.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM courses WHERE id=${input.courseId}::uuid FOR UPDATE`;
        await tx.$queryRaw`SELECT id FROM courses WHERE id=${input.copyCourseId}::uuid FOR UPDATE`;
        const receipt = receiptKey({ legacySetup: input });
        if (await this.replayed(tx, input.copyCourseId, receipt)) return;
        const inspection = await this.inspect(tx, input.copyCourseId);
        const { report } = inspection;
        if (
          report.libraryCourseId !== input.courseId ||
          report.hash !== input.expectedHash ||
          !report.releaseId
        )
          throw deny();
        if (inspection.linked) throw deny();
        await tx.courseSyncState.create({
          data: {
            courseId: input.copyCourseId,
            libraryCourseId: input.courseId,
            linkMethod: "LEGACY_LINKED",
            baseReleaseId: null,
            targetReleaseId: report.releaseId,
            targetReleaseNumber: report.releaseNumber,
            status: "PENDING",
          },
        });
        await tx.$executeRaw`INSERT INTO library_sync_links(copy_course_id,node_key,kind,state,evidence,meta,updated_at)
          SELECT ${input.copyCourseId}::uuid, node_key, kind, 'LOCAL_DELETED','MANUAL','{"legacyUnmatched":true}'::jsonb,now()
          FROM library_release_nodes WHERE release_id=${report.releaseId}::uuid AND kind <> 'COURSE'`;
        // UNKNOWN content and structure is explicit, not confused with absent.
        await this.seedBases(
          tx,
          input.copyCourseId,
          inspection.source,
          inspection.mine,
        );
        await this.queue(tx, input.copyCourseId);
        await this.audit.write(tx, {
          actorUserId: actor.userId,
          academyId: report.academyId,
          action: "content.library_sync.legacy_linked",
          targetType: "Course",
          targetId: input.copyCourseId,
          after: {
            libraryCourseId: input.courseId,
            releaseNumber: report.releaseNumber,
            unmatched: report.nodes.length,
            basePolicy: "UNKNOWN",
            sourceContentRevision: inspection.copiedRevision,
          },
        });
        await tx.librarySyncResolutionReceipt.create({
          data: {
            copyCourseId: input.copyCourseId,
            ...receipt,
            actorUserId: actor.userId,
            groupId: input.courseId,
            result: { linked: true },
          },
        });
      },
      { timeout: 60_000 },
    );
    this.jobs.requestDrain();
    return { linked: true };
  }

  /** An academy editor explicitly establishes identity, or acknowledges a local deletion. No guessed matches. */
  async resolveLink(
    identity: SupabaseIdentity,
    input: {
      academyId: string;
      courseId: string;
      nodeKey: string;
      localId: string | null;
      action?: "MATCH" | "KEEP_DELETED" | "ADD";
      expectedHash: string;
    },
  ) {
    const actor = await this.access.requirePermission(
      identity.authUserId,
      input.academyId,
      "curriculum.manage",
    );
    const { requestHash, requestKey } = receiptKey({ legacyIdentity: input });
    await this.db.$transaction(
      async (tx) => {
        const inspection = await this.inspectDecision(tx, input, {
          requestKey,
          requestHash,
        });
        if (!inspection) return;
        const recordDecision = () =>
          tx.librarySyncResolutionReceipt.create({
            data: {
              copyCourseId: input.courseId,
              requestKey,
              requestHash,
              actorUserId: actor.userId,
              groupId: input.nodeKey,
              result: { legacyIdentity: true },
            },
          });
        const { report } = inspection;
        const node = report.nodes.find((n) => n.nodeKey === input.nodeKey);
        if (!node || !report.releaseId) throw deny();
        if (
          (input.action === "ADD" || input.action === "KEEP_DELETED") &&
          input.localId !== null
        )
          throw deny();
        if (input.action === "MATCH" && !input.localId) throw deny();
        if (
          input.localId &&
          !report.candidates.some(
            (c) =>
              c.id === input.localId &&
              c.parentKey !== null &&
              node.parentKey !== null &&
              c.kind === node.kind &&
              c.materialType === node.materialType,
          )
        )
          throw deny();
        if (input.action === "ADD") {
          await tx.librarySyncLink.deleteMany({
            where: { copyCourseId: input.courseId, nodeKey: input.nodeKey },
          });
          await tx.librarySyncBase.deleteMany({
            where: { copyCourseId: input.courseId, nodeKey: input.nodeKey },
          });
          await this.queue(tx, input.courseId);
          await this.audit.write(tx, {
            actorUserId: actor.userId,
            academyId: input.academyId,
            action: "content.library_sync.link_resolved",
            targetType: "Course",
            targetId: input.courseId,
            after: { nodeKey: input.nodeKey, action: "ADD" },
          });
          await recordDecision();
          return;
        }
        await tx.librarySyncLink.update({
          where: {
            copyCourseId_nodeKey: {
              copyCourseId: input.courseId,
              nodeKey: input.nodeKey,
            },
          },
          data: {
            localId: input.localId,
            state: input.localId ? "LINKED" : "LOCAL_DELETED",
            meta: { legacyUnmatched: false },
            evidence: "MANUAL",
          },
        });
        const sourceNodes = inspection.source;
        if (input.localId) {
          await this.alignMatched(tx, input.courseId, inspection, [
            { nodeKey: input.nodeKey, localId: input.localId },
          ]);
        }
        // A deleted node's incoming revision has been explicitly acknowledged.
        if (!input.localId) {
          const excluded = new Set([input.nodeKey]);
          let grew = true;
          while (grew) {
            grew = false;
            for (const n of sourceNodes)
              if (
                n.parentKey &&
                excluded.has(n.parentKey) &&
                !excluded.has(n.key)
              ) {
                excluded.add(n.key);
                grew = true;
              }
          }
          const rows = sourceNodes
            .filter((n) => excluded.has(n.key))
            .map((n) => ({
              key: n.key,
              meta: {
                legacyUnmatched: false,
                legacyDeletedBase: {
                  nodeKey: n.key,
                  kind: n.kind,
                  materialType: n.materialType,
                  parentKey: n.parentKey,
                  ordinal: n.ordinal,
                  unitHashes: n.unitHashes,
                },
              },
            }));
          await tx.$executeRaw`UPDATE library_sync_links k SET state='LOCAL_DELETED',local_id=NULL,meta=v.meta,updated_at=now() FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) AS v(key uuid,meta jsonb) WHERE k.copy_course_id=${input.courseId}::uuid AND k.node_key=v.key`;
          await tx.librarySyncBase.deleteMany({
            where: {
              copyCourseId: input.courseId,
              nodeKey: { in: [...excluded] },
            },
          });
        }
        await this.queue(tx, input.courseId);
        await this.audit.write(tx, {
          actorUserId: actor.userId,
          academyId: input.academyId,
          action: "content.library_sync.link_resolved",
          targetType: "Course",
          targetId: input.courseId,
          after: { nodeKey: input.nodeKey, localId: input.localId },
        });
        await recordDecision();
      },
      { timeout: 60_000 },
    );
    this.jobs.requestDrain();
    return { resolved: true };
  }

  private async inspect(tx: Tx, copyId: string, academyId?: string) {
    const [copy] = await tx.$queryRaw<
      Array<{
        id: string;
        academyId: string;
        contentRevision: number;
        sourceCourseId: string;
        copiedRevision: number | null;
        sourceTitle: string;
        destinationTitle: string;
        academyName: string;
        linked: boolean;
        releaseId: string | null;
        releaseNumber: number | null;
      }>
    >`
      SELECT cp.id,cp.academy_id AS "academyId",cp.content_revision AS "contentRevision",m.id AS "sourceCourseId",
        cp.source_content_revision AS "copiedRevision",m.title AS "sourceTitle", cp.title AS "destinationTitle", a.name AS "academyName",
        EXISTS(SELECT 1 FROM course_sync_states s WHERE s.course_id=cp.id) AS linked,r.id AS "releaseId",r.number AS "releaseNumber"
      FROM courses cp JOIN academies a ON a.id=cp.academy_id AND a.kind='ACADEMY'
      JOIN courses m ON m.id=cp.source_course_id JOIN academies lib ON lib.id=m.academy_id AND lib.kind='LIBRARY' AND lib.organization_id=a.organization_id
      LEFT JOIN LATERAL (SELECT id,number FROM library_releases WHERE library_course_id=m.id ORDER BY number DESC LIMIT 1) r ON true
      WHERE cp.id=${copyId}::uuid AND (${academyId ?? null}::uuid IS NULL OR cp.academy_id=${academyId ?? null}::uuid)`;
    if (!copy) throw deny();
    const master = { id: copy.sourceCourseId };
    const release = copy.releaseId
      ? { id: copy.releaseId, number: copy.releaseNumber! }
      : null;
    const [projection, sourceRows] = await Promise.all([
      readCourseProjection(tx, copyId, { mode: "digest" }),
      release
        ? tx.libraryReleaseNode.findMany({
            where: { releaseId: release.id },
            orderBy: [{ ordinal: "asc" }, { nodeKey: "asc" }],
          })
        : Promise.resolve([]),
    ]);
    const mine = projectNodes(projection!, copyKeyMap(projection!, master.id));
    const source = sourceRows.map(storedReleaseView);
    const names = await readValues(
      tx,
      source.flatMap((n) =>
        Object.entries(n.unitHashes)
          .filter(([k]) => k.endsWith(".title"))
          .map(([, v]) => v),
      ),
    );
    const used = new Set(
      projection!.links.filter((l) => l.localId).map((l) => l.localId),
    );
    const linkOf = new Map(projection!.links.map((l) => [l.nodeKey, l]));
    const titleUnit = (kind: string) =>
      kind === "MODULE"
        ? "module.title"
        : kind === "LECTURE"
          ? "lecture.title"
          : "material.title";
    const mineNames = mine.map((n) => ({
      ...n,
      title: String(n.units[titleUnit(n.kind)] ?? ""),
    }));
    const sourceNames = source.map((n) => ({
      ...n,
      title: String(names.get(n.unitHashes[titleUnit(n.kind)]!) ?? ""),
    }));
    type Named = {
      key: string;
      parentKey: string | null;
      kind: string;
      materialType: string | null;
      title: string;
    };
    function index<T extends Named>(items: T[]) {
      const byKey = new Map(items.map((n) => [n.key, n]));
      const siblings = new Map<string, T[]>();
      const signature = (n: Named) =>
        JSON.stringify([n.parentKey, n.kind, n.materialType, n.title]);
      for (const n of items) {
        const k = signature(n);
        const group = siblings.get(k);
        if (group) group.push(n);
        else siblings.set(k, [n]);
      }
      return {
        peers: (n: Named) => siblings.get(signature(n)) ?? [],
        path: (n: T) => {
          const parts = [n.title];
          let parent = byKey.get(n.parentKey ?? "");
          while (parent && parent.kind !== "COURSE") {
            parts.unshift(parent.title);
            parent = byKey.get(parent.parentKey ?? "");
          }
          return parts.join(" › ");
        },
      };
    }
    const library = index(sourceNames);
    const campus = index(mineNames);
    const confirmedParent = (key: string | null) =>
      key === master.id || linkOf.get(key ?? "")?.state === "LINKED"
        ? key
        : null;
    const nodes = sourceNames
      .filter(
        (n) =>
          n.kind !== "COURSE" &&
          (!copy.linked || linkOf.get(n.key)?.meta?.legacyUnmatched),
      )
      .sort(
        (a, b) =>
          ({ COURSE: 0, MODULE: 1, LECTURE: 2, MATERIAL: 3 })[a.kind] -
          { COURSE: 0, MODULE: 1, LECTURE: 2, MATERIAL: 3 }[b.kind],
      )
      .map((n) => {
        const parentKey = confirmedParent(n.parentKey);
        const peers = campus.peers(n);
        const match = peers.length === 1 ? peers[0] : undefined;
        return {
          nodeKey: n.key,
          kind: n.kind,
          materialType: n.materialType,
          title: n.title,
          path: library.path(n),
          parentKey,
          localId: null,
          suggestedLocalId:
            parentKey &&
            n.title &&
            library.peers(n).length === 1 &&
            match &&
            !used.has(match.localId)
              ? match.localId
              : null,
        };
      });
    const hash = createHash("sha256")
      .update(
        canonicalJson({
          copyId,
          academyId: copy.academyId,
          libraryCourseId: master.id,
          release: release?.id ?? null,
          revision: copy.contentRevision,
          nodes: mine.map((n) => ({
            key: n.key,
            id: n.localId,
            parent: n.parentKey,
            ordinal: n.ordinal,
            visible: n.isVisible,
            hashes: hashUnits(n.units),
          })),
          links: projection!.links,
        }),
      )
      .digest("hex");
    return {
      source,
      mine,
      linked: copy.linked,
      copiedRevision: copy.copiedRevision,
      titles: {
        sourceTitle: copy.sourceTitle,
        destinationTitle: copy.destinationTitle,
        academyName: copy.academyName,
      },
      report: {
        academyId: copy.academyId,
        libraryCourseId: master.id,
        releaseId: release?.id ?? null,
        releaseNumber: release?.number ?? 0,
        hash,
        nodes,
        candidates: mineNames
          .filter((m) => m.kind !== "COURSE" && !used.has(m.localId))
          .map((m) => ({
            id: m.localId,
            title: campus.path(m),
            parentKey: confirmedParent(m.parentKey),
            kind: m.kind,
            materialType: m.materialType,
          })),
      },
    };
  }

  private async seedBases(
    tx: Tx,
    copyId: string,
    source: Inspection["source"],
    mine: Inspection["mine"],
    selected?: Set<string>,
  ) {
    const rows = new Map<string, { node: string; unit: string }>();
    const add = (node: string, unit: string) => {
      if (!selected || selected.has(node))
        rows.set(node + "\0" + unit, { node, unit });
    };
    for (const n of source) {
      for (const key of Object.keys(n.unitHashes as object))
        if (!key.startsWith("@")) add(n.key, key);
      add(n.key, "@presence");
      add(n.key, "@parent");
      add(n.key, "@order");
    }
    for (const n of mine) {
      if (n.key.startsWith("local:")) continue;
      for (const key of Object.keys(n.units))
        if (!key.startsWith("@")) add(n.key, key);
    }
    await tx.librarySyncBase.deleteMany({
      where: {
        copyCourseId: copyId,
        ...(selected ? { nodeKey: { in: [...selected] } } : {}),
      },
    });
    if (rows.size)
      await tx.$executeRaw`INSERT INTO library_sync_bases(copy_course_id,node_key,unit_key,base_state)
        SELECT ${copyId}::uuid,v.node,v.unit,'UNKNOWN' FROM jsonb_to_recordset(${JSON.stringify([...rows.values()])}::jsonb)
        AS v(node uuid, unit text)`;
  }

  private async inspectDecision(
    tx: Tx,
    input: { academyId: string; courseId: string; expectedHash: string },
    receipt: ReturnType<typeof receiptKey>,
  ) {
    const { courseId, academyId } = input;
    const state = await tx.courseSyncState.findFirst({
      where: { courseId, course: { academyId } },
      select: { libraryCourseId: true },
    });
    if (!state) throw deny();
    // Take the same locks, in the same order, as setup and publication.
    await tx.$queryRaw`SELECT id FROM courses WHERE id=${state.libraryCourseId}::uuid FOR UPDATE`;
    await tx.$queryRaw`SELECT id FROM courses WHERE id=${courseId}::uuid FOR UPDATE`;
    if (await this.replayed(tx, courseId, receipt)) return null;
    const inspection = await this.inspect(tx, courseId, academyId);
    if (
      !inspection.report.releaseId ||
      inspection.report.hash !== input.expectedHash
    )
      throw deny();
    return inspection;
  }

  private async replayed(
    tx: Tx,
    copyCourseId: string,
    receipt: ReturnType<typeof receiptKey>,
  ) {
    const saved = await tx.librarySyncResolutionReceipt.findUnique({
      where: {
        copyCourseId_requestKey: {
          copyCourseId,
          requestKey: receipt.requestKey,
        },
      },
      select: { requestHash: true },
    });
    if (saved && saved.requestHash !== receipt.requestHash) throw deny();
    return Boolean(saved);
  }

  async resolveMatches(
    identity: SupabaseIdentity,
    input: {
      academyId: string;
      courseId: string;
      expectedHash: string;
      matches: Pair[];
    },
  ) {
    const actor = await this.access.requirePermission(
      identity.authUserId,
      input.academyId,
      "curriculum.manage",
    );
    const { courseId, academyId } = input;
    const pairs = [...input.matches].sort((a, b) =>
      a.nodeKey.localeCompare(b.nodeKey),
    );
    if (
      !pairs.length ||
      pairs.length > 200 ||
      new Set(pairs.map((p) => p.nodeKey)).size !== pairs.length ||
      new Set(pairs.map((p) => p.localId)).size !== pairs.length
    )
      throw deny();
    const receipt = receiptKey({ legacyMatches: { ...input, matches: pairs } });
    await this.db.$transaction(
      async (tx) => {
        const inspection = await this.inspectDecision(tx, input, receipt);
        if (!inspection) return;
        const { report } = inspection;
        const suggestions = new Map(
          report.nodes.map((n) => [n.nodeKey, n.suggestedLocalId]),
        );
        if (pairs.some((p) => suggestions.get(p.nodeKey) !== p.localId))
          throw deny();
        const changed =
          await tx.$executeRaw`UPDATE library_sync_links k SET local_id=v."localId", state='LINKED',
        meta='{"legacyUnmatched":false}'::jsonb, evidence='MANUAL', updated_at=now()
        FROM jsonb_to_recordset(${JSON.stringify(pairs)}::jsonb) AS v("nodeKey" uuid,"localId" uuid)
        WHERE k.copy_course_id=${courseId}::uuid AND k.node_key=v."nodeKey" AND k.local_id IS NULL
        AND k.meta->>'legacyUnmatched'='true'`;
        if (changed !== pairs.length) throw deny();
        await this.alignMatched(tx, courseId, inspection, pairs);
        await this.queue(tx, courseId);
        await this.audit.write(tx, {
          actorUserId: actor.userId,
          academyId,
          action: "content.library_sync.link_resolved",
          targetType: "Course",
          targetId: courseId,
          after: { matches: pairs, releaseNumber: report.releaseNumber },
        });
        await tx.librarySyncResolutionReceipt.create({
          data: {
            copyCourseId: courseId,
            ...receipt,
            groupId: courseId,
            actorUserId: actor.userId,
            result: { resolved: true },
          },
        });
      },
      { timeout: 60_000 },
    );
    this.jobs.requestDrain();
    return { resolved: true };
  }

  private async alignMatched(
    tx: Tx,
    copyId: string,
    inspection: Inspection,
    pairs: Pair[],
  ) {
    const byKey = new Map(inspection.source.map((n) => [n.key, n]));
    const byId = new Map(inspection.mine.map((n) => [n.localId, n]));
    type Change = { id: string; old: string; next: string };
    const cases: Change[] = [],
      hints: Change[] = [],
      solutions: Change[] = [];
    const mappings: { node: string; options: Record<string, string> }[] = [];
    for (const { nodeKey, localId } of pairs) {
      const source = byKey.get(nodeKey)!;
      if (source.kind !== "MATERIAL") continue;
      const ours = hashUnits(byId.get(localId)!.units);
      const options: Record<string, string> = {};
      for (const [prefix, changes] of [
        ["exercise.testCase:", cases],
        ["exercise.hint:", hints],
        ["exercise.solution:", solutions],
        ["mc.option:", null],
      ] as const) {
        const sourceKeys = Object.keys(source.unitHashes).filter((k) =>
          k.startsWith(prefix),
        );
        const localKeys = Object.keys(ours).filter((k) => k.startsWith(prefix));
        const uniqueByHash = (
          keys: string[],
          hashes: Record<string, string>,
        ) => {
          const unique = new Map<string, string | null>();
          for (const key of keys) {
            const hash = hashes[key]!;
            unique.set(hash, unique.has(hash) ? null : key);
          }
          return unique;
        };
        const local = uniqueByHash(localKeys, ours);
        for (const [hash, key] of uniqueByHash(sourceKeys, source.unitHashes)) {
          const match = local.get(hash);
          if (!key || !match) continue;
          const old = match.slice(prefix.length),
            next = key.slice(prefix.length);
          if (!changes) options[next] = old.replace(/^local:/, "");
          else if (!(key in ours)) changes.push({ id: localId, old, next });
        }
      }
      if (Object.keys(options).length)
        mappings.push({ node: nodeKey, options });
    }
    if (cases.length || hints.length || solutions.length)
      await tx.$executeRaw`WITH cases AS (
        UPDATE exercise_test_cases t SET sync_key=v.next FROM jsonb_to_recordset(${JSON.stringify(cases)}::jsonb) v(id uuid,old uuid,next uuid)
        WHERE t.exercise_material_id=v.id AND t.sync_key=v.old), hints AS (
        UPDATE exercise_hints t SET sync_key=v.next FROM jsonb_to_recordset(${JSON.stringify(hints)}::jsonb) v(id uuid,old uuid,next uuid)
        WHERE t.exercise_material_id=v.id AND t.sync_key=v.old)
        UPDATE programming_exercise_solutions t SET sync_key=v.next FROM jsonb_to_recordset(${JSON.stringify(solutions)}::jsonb) v(id uuid,old uuid,next uuid)
        WHERE t.material_id=v.id AND t.sync_key=v.old`;
    if (mappings.length)
      await tx.$executeRaw`UPDATE library_sync_links k SET meta=k.meta || jsonb_build_object('optionMap',v.options), updated_at=now()
        FROM jsonb_to_recordset(${JSON.stringify(mappings)}::jsonb) v(node uuid,options jsonb)
        WHERE k.copy_course_id=${copyId}::uuid AND k.node_key=v.node`;
    const projection = await readCourseProjection(tx, copyId, {
      mode: "digest",
    });
    const mine = projectNodes(
      projection!,
      copyKeyMap(projection!, inspection.report.libraryCourseId),
    );
    await this.seedBases(
      tx,
      copyId,
      inspection.source,
      mine,
      new Set(pairs.map((p) => p.nodeKey)),
    );
  }

  private async queue(tx: Tx, copyId: string) {
    await tx.$executeRaw`WITH latest AS (SELECT r.id,r.number FROM library_releases r JOIN course_sync_states s ON s.library_course_id=r.library_course_id WHERE s.course_id=${copyId}::uuid ORDER BY r.number DESC LIMIT 1)
      UPDATE course_sync_states s SET target_release_id=r.id,target_release_number=r.number,last_synced_content_revision=NULL,status=CASE WHEN paused_at IS NULL THEN 'PENDING'::"LibrarySyncStatus" ELSE 'PAUSED'::"LibrarySyncStatus" END FROM latest r WHERE s.course_id=${copyId}::uuid`;
    await tx.$executeRaw`INSERT INTO library_sync_jobs(id,copy_course_id,target_release_id,target_release_number,status,next_attempt_at)
      SELECT gen_random_uuid(),course_id,target_release_id,target_release_number,'PENDING',now() FROM course_sync_states WHERE course_id=${copyId}::uuid AND paused_at IS NULL
      ON CONFLICT(copy_course_id) WHERE status='PENDING' DO UPDATE SET target_release_id=EXCLUDED.target_release_id,target_release_number=EXCLUDED.target_release_number,next_attempt_at=now()`;
  }
}
