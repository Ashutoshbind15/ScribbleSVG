import {
  getAnchorPoint,
  getElementBounds,
  getElementCenter,
  isBindable,
  measureTextSize,
  type ArrowElement,
  type BindableElement,
  type Bounds,
  type CircleElement,
  type CylinderElement,
  type DiagramDocument,
  type DiagramElement,
  type DiamondElement,
  type FreedrawElement,
  type IconElement,
  type ImageElement,
  type LineElement,
  type RectangleElement,
  type TextElement,
} from "@scribblesvg/core";

/**
 * A busy, 300-element production architecture diagram: two cloud regions of
 * grouped service clusters, an order pipeline flowchart, an observability
 * column, a legend and a layer of hand-drawn review notes. Connectors are
 * bound to real shapes inside and across groups, the way the editor saves
 * them. Built from fixed data and seeded noise, so every call returns the
 * same document.
 *
 * Icon ids match the playground's demo catalog; images use the playground's
 * sample image.
 */
export function buildLargeDiagram(): DiagramDocument {
  const d = new DiagramBuilder();

  d.text("title", 40, 20, "Storefront platform: production topology", 32);
  d.text("subtitle", 40, 68, "Two active regions, async order pipeline, shared observability. Revised after the Q3 failover drill.", 16);

  const clients = CLIENTS.map((client, i) => {
    const x = 520 + i * 760;
    d.icon(`clients/${client.id}/icon`, client.icon, x - 58, 136, 48, 48);
    return d.rect(`clients/${client.id}`, x, 130, 210, 64, client.label);
  });
  d.image("clients/storefront-screenshot", 40, 112, 220, 138, "Storefront home page");

  const regions = REGIONS.map((region) => buildRegion(d, region));

  for (const client of clients) {
    for (const region of regions) d.arrow(client, region.edge);
  }

  // Each datastore streams to its counterpart in the other region.
  for (const [name, primary] of regions[0]!.datastores) {
    const replica = regions[1]!.datastores.get(name);
    if (replica) d.line(primary, replica, "replication");
  }

  buildOrderPipeline(d);
  buildObservability(d, regions.map((region) => region.edge));
  buildLegend(d);
  buildDataPlatform(d, regions);
  buildReviewNotes(d);

  return {
    version: 1,
    viewport: { x: 1800, y: 1100, zoom: 0.4 },
    elements: d.elements,
  };
}

// ── Diagram content ──

interface ClusterSpec {
  id: string;
  title: string;
  services: string[];
  datastore: string;
  cache?: string;
  /** Services in other clusters this cluster's first service calls. */
  calls?: string[];
}

interface RegionSpec {
  id: string;
  label: string;
  bounds: Bounds;
  clusters: ClusterSpec[];
}

const CLIENTS = [
  { id: "web", label: "Web storefront", icon: "box" },
  { id: "mobile", label: "iOS and Android apps", icon: "wedge" },
  { id: "partners", label: "Partner API", icon: "box" },
];

const REGIONS: RegionSpec[] = [
  {
    id: "us-east",
    label: "us-east-1 (primary)",
    bounds: { x: 40, y: 290, width: 1500, height: 1290 },
    clusters: [
      { id: "checkout", title: "Checkout", services: ["cart-api", "order-api", "pricing-worker", "promo-rules"], datastore: "orders-db\n(Postgres)", cache: "session\ncache", calls: ["payments", "notifications"] },
      { id: "catalog", title: "Catalog", services: ["product-api", "inventory-sync", "media-resizer"], datastore: "catalog-db\n(Postgres)", cache: "hot SKUs" },
      { id: "accounts", title: "Accounts", services: ["identity-api", "profile-api"], datastore: "users-db\n(Postgres)", cache: "tokens", calls: ["checkout"] },
      { id: "search", title: "Search", services: ["query-api", "indexer", "legacy-search"], datastore: "search index\n(OpenSearch)", calls: ["catalog"] },
      { id: "payments", title: "Payments", services: ["payments-api", "fraud-scorer", "refunds-worker", "ledger-writer"], datastore: "ledger-db\n(Postgres)", cache: "idempotency\nkeys" },
      { id: "notifications", title: "Notifications", services: ["email-sender", "push-gateway"], datastore: "outbox\n(DynamoDB)", calls: ["accounts"] },
    ],
  },
  {
    id: "eu-west",
    label: "eu-west-1 (active, EU data residency)",
    bounds: { x: 1640, y: 290, width: 1500, height: 1290 },
    clusters: [
      { id: "checkout", title: "Checkout", services: ["cart-api", "order-api", "pricing-worker"], datastore: "orders-db\n(Postgres)", cache: "session\ncache", calls: ["payments"] },
      { id: "catalog", title: "Catalog", services: ["product-api", "inventory-sync"], datastore: "catalog-db\n(Postgres)", cache: "hot SKUs" },
      { id: "accounts", title: "Accounts", services: ["identity-api", "profile-api", "consent-api"], datastore: "users-db\n(Postgres)", cache: "tokens", calls: ["checkout"] },
      { id: "payments", title: "Payments", services: ["payments-api", "fraud-scorer", "ledger-writer"], datastore: "ledger-db\n(Postgres)", cache: "idempotency\nkeys" },
      { id: "vault", title: "Compliance vault", services: ["pii-tokenizer", "export-jobs"], datastore: "vault\n(KMS-backed)", calls: ["accounts"] },
      { id: "search", title: "Search (read-only)", services: ["query-api", "index-follower"], datastore: "search index\n(OpenSearch)", cache: "query\ncache", calls: ["catalog"] },
    ],
  },
];

interface BuiltRegion {
  edge: RectangleElement;
  datastores: Map<string, CylinderElement>;
}

function buildRegion(d: DiagramBuilder, region: RegionSpec): BuiltRegion {
  const { x, y, width } = region.bounds;
  d.rect(`${region.id}/frame`, x, y, width, region.bounds.height);
  d.text(`${region.id}/label`, x + 16, y + 12, region.label, 20);

  const edge = d.rect(`${region.id}/edge-lb`, x + width / 2 - 110, y + 60, 220, 60, "Edge load balancer");
  d.icon(`${region.id}/cdn`, "wedge", x + width / 2 + 130, y + 62, 56, 56, "CDN");

  const bus = d.rect(`${region.id}/event-bus`, x + 30, y + 1206, width - 60, 56, "Event bus (Kafka)");
  const entries = new Map<string, RectangleElement>();
  const datastores = new Map<string, CylinderElement>();
  region.clusters.forEach((cluster, i) => {
    const column = i % 3;
    const row = Math.floor(i / 3);
    const built = buildCluster(d, `${region.id}/${cluster.id}`, cluster, {
      x: x + 30 + column * 490,
      y: y + 180 + row * 550,
      width: 460,
      height: 420 + (cluster.services.length - 3) * 40,
    });
    entries.set(cluster.id, built.entry);
    datastores.set(cluster.id, built.datastore);
    d.arrow(edge, built.entry);
    d.line(built.publisher, bus, "publishes");
  });

  for (const cluster of region.clusters) {
    for (const callee of cluster.calls ?? []) {
      d.arrow(entries.get(cluster.id)!, entries.get(callee)!);
    }
  }
  return { edge, datastores };
}

/** One grouped service cluster: frame, title, services, datastore and cache. */
function buildCluster(d: DiagramBuilder, id: string, spec: ClusterSpec, frame: Bounds) {
  return d.group(id, () => {
    d.rect(`${id}/frame`, frame.x, frame.y, frame.width, frame.height);
    d.text(`${id}/title`, frame.x + 14, frame.y + 10, spec.title, 18);
    d.icon(`${id}/badge`, "box", frame.x + frame.width - 46, frame.y + 10, 32, 32);

    const datastore = d.cylinder(`${id}/datastore`, frame.x + 290, frame.y + 70, 140, 120, spec.datastore);
    const cache = spec.cache
      ? d.circle(`${id}/cache`, frame.x + 360, frame.y + 290, 50, spec.cache)
      : undefined;

    const services = spec.services.map((name, i) =>
      d.rect(`${id}/${name}`, frame.x + 20, frame.y + 56 + i * 84, 200 + (name.length % 3) * 10, 58, name),
    );
    for (const service of services) d.arrow(service, datastore);
    if (cache) d.arrow(services[0]!, cache);
    return { entry: services[0]!, publisher: services[services.length - 1]!, datastore };
  });
}

function buildOrderPipeline(d: DiagramBuilder) {
  const top = 1640;
  d.rect("pipeline/frame", 40, top, 2140, 400);
  d.text("pipeline/title", 56, top + 12, "Order pipeline (async, one queue per step)", 20);

  const mid = top + 190;
  const placed = d.circle("pipeline/placed", 130, mid, 50, "Order\nplaced");
  const reserve = d.rect("pipeline/reserve", 240, mid - 35, 180, 70, "Reserve stock");
  const inStock = d.diamond("pipeline/in-stock", 480, mid - 60, 170, 120, "In stock?");
  const charge = d.rect("pipeline/charge", 720, mid - 35, 180, 70, "Charge card");
  const paid = d.diamond("pipeline/paid", 960, mid - 60, 170, 120, "Payment ok?");
  const pack = d.rect("pipeline/pack", 1200, mid - 35, 180, 70, "Pick and pack");
  const ship = d.rect("pipeline/ship", 1440, mid - 35, 180, 70, "Hand to carrier");
  const done = d.circle("pipeline/done", 1720, mid, 50, "Delivered");
  const backorder = d.rect("pipeline/backorder", 475, mid + 100, 180, 64, "Back-order and\nnotify customer");
  const release = d.rect("pipeline/release", 955, mid + 100, 180, 64, "Release stock");
  const cancelled = d.circle("pipeline/cancelled", 1270, mid + 132, 42, "Cancelled");
  const retry = d.rect("pipeline/retry", 955, top + 52, 180, 56, "Retry charge (x3)");

  d.arrow(placed, reserve);
  d.arrow(reserve, inStock);
  d.arrow(inStock, charge);
  d.text("pipeline/yes-stock", 662, mid - 26, "yes", 14);
  d.arrow(inStock, backorder);
  d.text("pipeline/no-stock", 574, mid + 66, "no", 14);
  d.arrow(charge, paid);
  d.arrow(paid, pack);
  d.text("pipeline/yes-paid", 1142, mid - 26, "yes", 14);
  d.arrow(paid, release);
  d.text("pipeline/no-paid", 1054, mid + 66, "no", 14);
  d.arrow(paid, retry);
  d.arrow(retry, charge);
  d.arrow(release, cancelled);
  d.arrow(pack, ship);
  d.arrow(ship, done);
  d.line(backorder, reserve, "restock");
}

function buildObservability(d: DiagramBuilder, edges: RectangleElement[]) {
  const x = 2260;
  const top = 1640;
  const { metrics } = d.group("observability", () => {
    d.rect("observability/frame", x, top, 880, 400);
    d.text("observability/title", x + 16, top + 12, "Observability", 20);
    const metrics = d.cylinder("observability/metrics", x + 30, top + 70, 150, 110, "metrics\n(Prometheus)");
    const logs = d.cylinder("observability/logs", x + 30, top + 220, 150, 110, "logs\n(Loki)");
    const traces = d.cylinder("observability/traces", x + 220, top + 145, 150, 110, "traces\n(Tempo)");
    const alerts = d.rect("observability/alerting", x + 430, top + 90, 180, 64, "Alert rules");
    const pager = d.icon("observability/pager", "box", x + 460, top + 200, 64, 64, "On-call");
    d.arrow(metrics, alerts);
    d.arrow(logs, alerts);
    d.arrow(alerts, pager);
    d.line(metrics, traces);
    d.line(logs, traces);
    d.image("observability/latency-dashboard", x + 650, top + 60, 210, 131, "p99 latency dashboard");
    d.text("observability/latency-caption", x + 650, top + 196, "p99 checkout latency", 13);
    d.image("observability/error-dashboard", x + 650, top + 220, 210, 131, "Error budget dashboard");
    d.text("observability/error-caption", x + 650, top + 356, "error budget burn", 13);
    return { metrics };
  });
  for (const edge of edges) {
    d.line(edge, metrics);
  }
}

function buildLegend(d: DiagramBuilder) {
  const x = 3200;
  const y = 290;
  d.group("legend", () => {
    d.rect("legend/frame", x, y, 260, 330);
    d.text("legend/title", x + 16, y + 12, "Legend", 18);
    d.rect("legend/service", x + 20, y + 54, 70, 40);
    d.text("legend/service-label", x + 106, y + 64, "service", 14);
    d.cylinder("legend/datastore", x + 25, y + 110, 60, 56);
    d.text("legend/datastore-label", x + 106, y + 128, "datastore", 14);
    d.circle("legend/cache", x + 55, y + 210, 26);
    d.text("legend/cache-label", x + 106, y + 200, "cache", 14);
    const primary = d.rect("legend/primary", x + 20, y + 262, 26, 26);
    const replica = d.rect("legend/replica", x + 64, y + 262, 26, 26);
    d.text("legend/replication-label", x + 106, y + 266, "replication", 14);
    d.line(primary, replica);
  });
}

function buildDataPlatform(d: DiagramBuilder, regions: BuiltRegion[]) {
  const x = 3200;
  const y = 680;
  const ingest = d.group("data-platform", () => {
    d.rect("data-platform/frame", x, y, 420, 900);
    d.text("data-platform/title", x + 16, y + 12, "Data platform", 20);
    const ingest = d.rect("data-platform/cdc-ingest", x + 30, y + 70, 200, 58, "cdc-ingest");
    const models = d.rect("data-platform/models", x + 30, y + 330, 200, 58, "dbt models");
    const reports = d.rect("data-platform/reports", x + 30, y + 470, 200, 58, "finance reports");
    const warehouse = d.cylinder("data-platform/warehouse", x + 250, y + 180, 140, 130, "warehouse\n(columnar)");
    d.arrow(ingest, warehouse);
    d.arrow(warehouse, models);
    d.arrow(models, reports);
    d.image("data-platform/bi-dashboard", x + 30, y + 600, 300, 188, "Revenue by region dashboard");
    d.text("data-platform/bi-caption", x + 30, y + 800, "daily revenue by region", 13);
    return ingest;
  });
  // Change data capture from the order and ledger stores of both regions.
  for (const region of regions) {
    for (const name of ["checkout", "payments"]) {
      const store = region.datastores.get(name);
      if (store) d.line(store, ingest, "cdc");
    }
  }
}

/** Hand-drawn review markup on top of the finished diagram. */
function buildReviewNotes(d: DiagramBuilder) {
  d.stroke("notes/title-underline", squiggle(40, 106, 640, 3, 7));

  const hot = getElementBounds(d.get("us-east/payments/datastore"));
  d.stroke("notes/hot-partition-ring", loop(hot, 26, 11));
  d.text("notes/hot-partition", hot.x - 120, hot.y - 150, "Hot partition during sales:\nshard by merchant before Q4", 15);
  d.stroke("notes/hot-partition-arrow", curveArrow(hot.x + 60, hot.y - 110, hot.x + hot.width / 2, hot.y - 30, 13));

  const legacy = getElementBounds(d.get("us-east/search/legacy-search"));
  d.stroke("notes/legacy-strike", squiggle(legacy.x - 6, legacy.y + legacy.height / 2, legacy.width + 12, 2, 17));
  d.text("notes/legacy-note", legacy.x + legacy.width + 14, legacy.y + 4, "remove after\nindexer v2", 14);

  const vault = getElementBounds(d.get("eu-west/vault/frame"));
  d.stroke("notes/vault-question", questionMark(vault.x + 250, vault.y + 250, 19));
  d.text("notes/vault-note", vault.x + 280, vault.y + 240, "Does export-jobs\nneed its own KMS key?", 14);

  const failover = getElementBounds(d.get("eu-west/edge-lb"));
  d.stroke("notes/failover-ring", loop(failover, 18, 23));
  d.text("notes/failover-note", failover.x - 250, failover.y + 4, "Failover drill: 41 s\nto shift traffic", 14);

  for (const [i, id] of ["pipeline/reserve", "pipeline/charge", "pipeline/pack"].entries()) {
    const step = getElementBounds(d.get(id));
    d.stroke(`notes/check-${i}`, tick(step.x + step.width - 14, step.y - 18, 29 + i));
  }

  const clientsBox: Bounds = { x: 440, y: 120, width: 1800, height: 84 };
  d.stroke("notes/clients-bracket", bracket(clientsBox, 31));
  d.text("notes/clients-note", 2280, 140, "All clients pin TLS 1.3\nfrom 2025-06", 14);

  const queue = getElementBounds(d.get("pipeline/retry"));
  d.stroke("notes/retry-ring", loop(queue, 14, 37));
  d.text("notes/retry-note", queue.x + queue.width + 26, queue.y + 4, "Backoff is linear today,\nmake it exponential", 14);

  const consent = getElementBounds(d.get("eu-west/accounts/consent-api"));
  d.stroke("notes/consent-ring", loop(consent, 12, 41));
  d.text("notes/consent-note", consent.x + 40, consent.y + consent.height + 52, "New in v3: must ship\nbefore the US region gets it", 14);
  d.stroke("notes/consent-arrow", curveArrow(consent.x + 60, consent.y + consent.height + 48, consent.x + 40, consent.y + consent.height + 14, 43));

  const alerting = getElementBounds(d.get("observability/alerting"));
  d.stroke("notes/check-alerting", tick(alerting.x + alerting.width - 14, alerting.y - 18, 47));

  const warehouse = getElementBounds(d.get("data-platform/warehouse"));
  d.stroke("notes/warehouse-ring", loop(warehouse, 16, 53));
  d.text("notes/warehouse-note", warehouse.x - 10, warehouse.y + warehouse.height + 28, "CDC lag alarms\nat 5 min", 14);

  const backorder = getElementBounds(d.get("pipeline/backorder"));
  d.stroke("notes/backorder-underline", squiggle(backorder.x, backorder.y + backorder.height + 10, backorder.width, 2, 59));
  d.text("notes/backorder-note", backorder.x + backorder.width + 16, backorder.y + 20, "SLA: notify within 1 h", 14);

  const orders = getElementBounds(d.get("us-east/checkout/order-api"));
  const checkout = getElementBounds(d.get("us-east/checkout/frame"));
  d.stroke("notes/orders-flag", exclamation(orders.x + orders.width + 14, orders.y + 8, 61));
  d.text("notes/orders-note", checkout.x + 20, checkout.y + checkout.height - 64, "order-api p99 spikes\nat 18:00 UTC daily", 13);

  const proposal: Bounds = { x: 3440, y: 1090, width: 160, height: 56 };
  d.stroke("notes/recs-sketch", sketchBox(proposal, 67));
  d.text("notes/recs-label", proposal.x + 30, proposal.y + 18, "recs-api?", 16);
}

// ── Builder ──

class DiagramBuilder {
  readonly elements: DiagramElement[] = [];
  private readonly byId = new Map<string, DiagramElement>();
  private groupId: string | undefined;

  get<T extends DiagramElement = DiagramElement>(id: string): T {
    const element = this.byId.get(id);
    if (!element) throw new Error(`No element "${id}" in the large diagram`);
    return element as T;
  }

  group<T>(id: string, build: () => T): T {
    this.groupId = id;
    try {
      return build();
    } finally {
      this.groupId = undefined;
    }
  }

  rect(id: string, x: number, y: number, width: number, height: number, text?: string) {
    return this.add<RectangleElement>({ type: "rectangle", id, x, y, width, height, ...label(text) });
  }

  cylinder(id: string, x: number, y: number, width: number, height: number, text?: string) {
    return this.add<CylinderElement>({ type: "cylinder", id, x, y, width, height, ...label(text) });
  }

  diamond(id: string, x: number, y: number, width: number, height: number, text?: string) {
    return this.add<DiamondElement>({ type: "diamond", id, x, y, width, height, ...label(text) });
  }

  circle(id: string, cx: number, cy: number, radius: number, text?: string) {
    return this.add<CircleElement>({ type: "circle", id, cx, cy, radius, ...label(text) });
  }

  icon(id: string, iconId: string, x: number, y: number, width: number, height: number, text?: string) {
    return this.add<IconElement>({ type: "icon", id, iconId, x, y, width, height, ...label(text) });
  }

  image(id: string, x: number, y: number, width: number, height: number, alt: string) {
    return this.add<ImageElement>({
      type: "image", id, src: "/sample-image.svg", x, y, width, height,
      naturalWidth: 480, naturalHeight: 300, alt,
    });
  }

  text(id: string, x: number, y: number, text: string, fontSize: number) {
    return this.add<TextElement>({ type: "text", id, x, y, text, fontSize, ...measureTextSize(text, fontSize) });
  }

  arrow(from: BindableElement, to: BindableElement) {
    return this.add<ArrowElement>({ type: "arrow", id: `${from.id}->${to.id}`, ...bind(from, to) });
  }

  line(from: BindableElement, to: BindableElement, kind = "link") {
    return this.add<LineElement>({ type: "line", id: `${from.id}~${kind}~${to.id}`, ...bind(from, to) });
  }

  stroke(id: string, points: [number, number][]) {
    return this.add<FreedrawElement>({ type: "freedraw", id, points });
  }

  private add<T extends DiagramElement>(element: Omit<T, "seed" | "groupId">): T {
    if (this.byId.has(element.id)) throw new Error(`Duplicate element id "${element.id}"`);
    const full = {
      ...element,
      seed: seedFor(this.elements.length),
      ...(this.groupId !== undefined ? { groupId: this.groupId } : {}),
    } as T;
    this.elements.push(full);
    this.byId.set(full.id, full);
    return full;
  }
}

function label(text: string | undefined): { text?: string } {
  return text === undefined ? {} : { text };
}

/** Endpoints on both shapes' outlines, aimed at each other's centres, as the editor anchors them. */
function bind(from: BindableElement, to: BindableElement) {
  if (!isBindable(from) || !isBindable(to)) throw new Error("Connectors bind to shapes only");
  const start = getAnchorPoint(from, getElementCenter(to));
  const end = getAnchorPoint(to, getElementCenter(from));
  return {
    startX: start.x, startY: start.y, endX: end.x, endY: end.y,
    startBinding: from.id, endBinding: to.id,
  };
}

/** Stable Rough.js seed per position: Knuth's multiplicative hash, kept positive. */
function seedFor(index: number): number {
  return (Math.imul(index + 1, 2654435761) >>> 1) || 1;
}

// ── Hand-drawn strokes ──

/** Deterministic noise in [-1, 1) (mulberry32). */
function noise(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (((t ^ (t >>> 14)) >>> 0) / 4294967296) * 2 - 1;
  };
}

type Points = [number, number][];

/** A loose ring around `box`, overshooting its start like a quick pencil loop. */
function loop(box: Bounds, margin: number, seed: number): Points {
  const jitter = noise(seed);
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  const rx = box.width / 2 + margin;
  const ry = box.height / 2 + margin;
  const points: Points = [];
  const steps = 72;
  for (let i = 0; i <= steps * 1.12; i++) {
    const t = -Math.PI / 2 + (i / steps) * Math.PI * 2;
    const drift = 1 + 0.04 * jitter() + (0.06 * i) / steps;
    points.push([cx + Math.cos(t) * rx * drift, cy + Math.sin(t) * ry * drift]);
  }
  return points;
}

/** A wavy horizontal stroke, as for an underline or a strike-through. */
function squiggle(x: number, y: number, width: number, amplitude: number, seed: number): Points {
  const jitter = noise(seed);
  const points: Points = [];
  for (let px = 0; px <= width; px += 8) {
    points.push([x + px + jitter(), y + Math.sin(px / 23) * amplitude + jitter()]);
  }
  return points;
}

/** A curved stroke from (x1, y1) to (x2, y2) finished with a drawn head. */
function curveArrow(x1: number, y1: number, x2: number, y2: number, seed: number): Points {
  const jitter = noise(seed);
  const bend = { x: (x1 + x2) / 2 + 40, y: (y1 + y2) / 2 - 10 };
  const points: Points = [];
  for (let i = 0; i <= 30; i++) {
    const t = i / 30;
    const u = 1 - t;
    points.push([
      u * u * x1 + 2 * u * t * bend.x + t * t * x2 + jitter() * 0.6,
      u * u * y1 + 2 * u * t * bend.y + t * t * y2 + jitter() * 0.6,
    ]);
  }
  points.push([x2 + 12, y2 - 9], [x2, y2], [x2 - 3, y2 - 15]);
  return points;
}

function questionMark(x: number, y: number, seed: number): Points {
  const jitter = noise(seed);
  const points: Points = [];
  for (let i = 0; i <= 24; i++) {
    const t = Math.PI * 1.1 - (i / 24) * Math.PI * 1.6;
    points.push([x + Math.cos(t) * 16 + jitter() * 0.5, y + Math.sin(t) * -16 + jitter() * 0.5]);
  }
  for (let i = 1; i <= 6; i++) points.push([x + jitter() * 0.5, y + 16 + i * 4]);
  return points;
}

function exclamation(x: number, y: number, seed: number): Points {
  const jitter = noise(seed);
  const points: Points = [];
  for (let i = 0; i <= 8; i++) points.push([x + jitter() * 0.6, y + i * 4]);
  points.push([x, y + 40], [x + 0.5, y + 42]);
  return points;
}

/** A box drawn freehand, corners slightly overshot, for a proposed component. */
function sketchBox(box: Bounds, seed: number): Points {
  const jitter = noise(seed);
  const corners: Points = [
    [box.x, box.y], [box.x + box.width, box.y],
    [box.x + box.width, box.y + box.height], [box.x, box.y + box.height], [box.x + 6, box.y - 4],
  ];
  const points: Points = [];
  for (let c = 0; c < corners.length - 1; c++) {
    const [ax, ay] = corners[c]!;
    const [bx, by] = corners[c + 1]!;
    for (let i = 0; i < 12; i++) {
      const t = i / 12;
      points.push([ax + (bx - ax) * t + jitter(), ay + (by - ay) * t + jitter()]);
    }
  }
  return points;
}

function tick(x: number, y: number, seed: number): Points {
  const jitter = noise(seed);
  const points: Points = [
    [x, y + 8], [x + 3, y + 11], [x + 6, y + 15], [x + 9, y + 10],
    [x + 13, y + 3], [x + 18, y - 4], [x + 23, y - 10],
  ];
  return points.map(([px, py]) => [px + jitter() * 0.4, py + jitter() * 0.4]);
}

/** An open curly bracket drawn under `box`, grouping what sits above it. */
function bracket(box: Bounds, seed: number): Points {
  const jitter = noise(seed);
  const points: Points = [];
  const bottom = box.y + box.height;
  for (let px = 0; px <= box.width; px += 20) {
    const t = px / box.width;
    const dip = 12 * Math.sin(Math.PI * t) + (Math.abs(t - 0.5) < 0.02 ? 10 : 0);
    points.push([box.x + px + jitter(), bottom + dip + jitter()]);
  }
  return points;
}
