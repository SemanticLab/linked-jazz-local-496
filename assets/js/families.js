// Data-driven family tree layout and renderer for Local 496 Wikibase data.
// Groups connected relatives into standalone family trees, solves generations
// and horizontal order from SPARQL relations, renders accessible person cards
// with crisp orthogonal SVG connectors, and shows Wikibase citations on select.

import { ITEM_URL } from "./queries.js";

const SVG_NS = "http://www.w3.org/2000/svg";
const WIKIDATA_URL = "https://www.wikidata.org/wiki/";

const CARD_W = 176;
const COL_GAP = 28;
const PARTNER_GAP = 34;
const LATERAL_GAP = 58;
const ROW_GAP = 50;
const PAD_X = 12;
const PAD_Y = 16;

// Kinship QIDs in base.semlab.io (with English label fallbacks for any future terms).
const PARENT_KIN = new Set(["Q20650", "Q21218"]);        // father, mother
const CHILD_KIN = new Set(["Q21219"]);                   // son
const GRANDPARENT_KIN = new Set(["Q44362"]);             // grandfather
const GRANDCHILD_KIN = new Set(["Q44363"]);              // grandson
const AUNT_UNCLE_KIN = new Set(["Q21220"]);              // aunt
const NEPHEW_NIECE_KIN = new Set(["Q21587", "Q53027"]);  // nephew, niece
const SIBLING_KIN = new Set(["Q20649"]);                 // sibling

const collator = new Intl.Collator("en", { sensitivity: "base", numeric: true });

function h(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === false || value == null) continue;
    if (key === "class") node.className = value;
    else if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
    else node.setAttribute(key, value === true ? "" : value);
  }
  for (const child of children.flat()) {
    if (child == null || child === false) continue;
    node.append(child.nodeType ? child : document.createTextNode(child));
  }
  return node;
}

function svgEl(tag, attrs = {}, text) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value != null) node.setAttribute(key, String(value));
  }
  if (text != null) node.textContent = text;
  return node;
}

function pairKey(a, b) {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

function mergeSources(target, incoming) {
  for (const src of incoming) {
    if (!target.some((s) => s.id === src.id && s.page === src.page)) {
      target.push(src);
    }
  }
}

/** Classify a directed link (person -> relative, where relation says what relative is to person). */
function classifyLink(link) {
  if (link.kind === "partner") return "partner";
  const rel = (link.relation || "").toLowerCase();
  if (PARENT_KIN.has(link.kin) || rel === "father" || rel === "mother" || rel === "parent") return "parent";
  if (CHILD_KIN.has(link.kin) || rel === "son" || rel === "daughter" || rel === "child") return "child";
  if (GRANDPARENT_KIN.has(link.kin) || rel === "grandfather" || rel === "grandmother") return "grandparent";
  if (GRANDCHILD_KIN.has(link.kin) || rel === "grandson" || rel === "granddaughter") return "grandchild";
  if (AUNT_UNCLE_KIN.has(link.kin) || rel === "aunt" || rel === "uncle") return "auntUncle";
  if (NEPHEW_NIECE_KIN.has(link.kin) || rel === "nephew" || rel === "niece") return "nephewNiece";
  if (SIBLING_KIN.has(link.kin) || rel === "sibling" || rel === "brother" || rel === "sister") return "sibling";
  return "other";
}

/** Build a normalized family graph and partition it into connected components. */
export function buildFamilies(people, links) {
  const byId = new Map(people.map((p) => [p.id, p]));
  const statementsByPerson = new Map(people.map((p) => [p.id, []]));

  const parentOf = new Map();       // `${parent}|${child}` -> { parent, child, sources }
  const partners = new Map();       // pairKey -> { a, b, sources }
  const siblings = new Map();       // pairKey -> { a, b, sources }
  const grandparentOf = new Map();  // `${gp}|${gc}` -> { gp, gc, sources }
  const auntUncleOf = new Map();    // `${elder}|${younger}` -> { elder, younger, label, sources }
  const otherRelative = new Map();  // pairKey -> { a, b, label, sources }

  const upsertDirected = (map, from, to, extra, sources) => {
    const key = `${from}|${to}`;
    let entry = map.get(key);
    if (!entry) {
      entry = { ...extra, sources: [] };
      map.set(key, entry);
    } else if (extra.label && (!entry.label || entry.label === "aunt/uncle")) {
      entry.label = extra.label;
    }
    mergeSources(entry.sources, sources);
  };

  const upsertUndirected = (map, a, b, extra, sources) => {
    const key = pairKey(a, b);
    let entry = map.get(key);
    if (!entry) {
      const [first, second] = a < b ? [a, b] : [b, a];
      entry = { a: first, b: second, ...extra, sources: [] };
      map.set(key, entry);
    } else if (extra.label && !entry.label) {
      entry.label = extra.label;
    }
    mergeSources(entry.sources, sources);
  };

  for (const link of links) {
    if (!byId.has(link.person) || !byId.has(link.relative)) continue;
    statementsByPerson.get(link.person).push(link);

    const role = classifyLink(link);
    if (role === "parent") {
      upsertDirected(parentOf, link.relative, link.person, { parent: link.relative, child: link.person }, link.sources);
    } else if (role === "child") {
      upsertDirected(parentOf, link.person, link.relative, { parent: link.person, child: link.relative }, link.sources);
    } else if (role === "partner") {
      upsertUndirected(partners, link.person, link.relative, {}, link.sources);
    } else if (role === "sibling") {
      upsertUndirected(siblings, link.person, link.relative, {}, link.sources);
    } else if (role === "grandparent") {
      upsertDirected(grandparentOf, link.relative, link.person, { gp: link.relative, gc: link.person }, link.sources);
    } else if (role === "grandchild") {
      upsertDirected(grandparentOf, link.person, link.relative, { gp: link.person, gc: link.relative }, link.sources);
    } else if (role === "auntUncle") {
      upsertDirected(auntUncleOf, link.relative, link.person, { elder: link.relative, younger: link.person, label: link.relation || "aunt" }, link.sources);
    } else if (role === "nephewNiece") {
      upsertDirected(auntUncleOf, link.person, link.relative, { elder: link.person, younger: link.relative, label: "aunt/uncle" }, link.sources);
    } else {
      upsertUndirected(otherRelative, link.person, link.relative, { label: link.relation || "" }, link.sources);
    }
  }

  // Build adjacency for connected-component discovery.
  const adj = new Map(people.map((p) => [p.id, new Set()]));
  const connect = (u, v) => {
    adj.get(u)?.add(v);
    adj.get(v)?.add(u);
  };
  for (const e of parentOf.values()) connect(e.parent, e.child);
  for (const e of partners.values()) connect(e.a, e.b);
  for (const e of siblings.values()) connect(e.a, e.b);
  for (const e of grandparentOf.values()) connect(e.gp, e.gc);
  for (const e of auntUncleOf.values()) connect(e.elder, e.younger);
  for (const e of otherRelative.values()) connect(e.a, e.b);

  const visited = new Set();
  const components = [];

  for (const person of people) {
    if (visited.has(person.id)) continue;
    const ids = new Set();
    const queue = [person.id];
    visited.add(person.id);
    while (queue.length) {
      const id = queue.shift();
      ids.add(id);
      for (const next of adj.get(id) || []) {
        if (!visited.has(next)) {
          visited.add(next);
          queue.push(next);
        }
      }
    }

    const compPeople = [...ids].map((id) => byId.get(id));
    const inComp = (id) => ids.has(id);
    const comp = {
      people: compPeople,
      byId: new Map(compPeople.map((p) => [p.id, p])),
      parentOf: [...parentOf.values()].filter((e) => inComp(e.parent) && inComp(e.child)),
      partners: [...partners.values()].filter((e) => inComp(e.a) && inComp(e.b)),
      siblings: [...siblings.values()].filter((e) => inComp(e.a) && inComp(e.b)),
      grandparentOf: [...grandparentOf.values()].filter((e) => inComp(e.gp) && inComp(e.gc)),
      auntUncleOf: [...auntUncleOf.values()].filter((e) => inComp(e.elder) && inComp(e.younger)),
      otherRelative: [...otherRelative.values()].filter((e) => inComp(e.a) && inComp(e.b)),
      statementsByPerson,
    };

    // Derive a natural title from the core Local 496 member(s) in this tree.
    const coreDegree = new Map(compPeople.map((p) => [p.id, 0]));
    for (const e of [...comp.parentOf, ...comp.partners, ...comp.siblings, ...comp.auntUncleOf]) {
      const u = e.parent ?? e.a ?? e.elder;
      const v = e.child ?? e.b ?? e.younger;
      coreDegree.set(u, (coreDegree.get(u) || 0) + 1);
      coreDegree.set(v, (coreDegree.get(v) || 0) + 1);
    }
    const unionMembers = compPeople.filter((p) => p.local496);
    const coreUnion = unionMembers.filter((p) => (coreDegree.get(p.id) || 0) > 0);
    const anchors = (coreUnion.length ? coreUnion : unionMembers.length ? unionMembers : compPeople)
      .slice()
      .sort((a, b) => collator.compare(a.name, b.name));

    if (anchors.length === 1) {
      comp.title = `${anchors[0].name} family`;
    } else if (anchors.length === 2 && anchors[0].family === anchors[1].family) {
      const stripFamily = (name, fam) => name.replace(new RegExp(`\\s+${fam.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i"), "");
      comp.title = `${stripFamily(anchors[0].name, anchors[0].family)} & ${stripFamily(anchors[1].name, anchors[1].family)} ${anchors[0].family} family`;
    } else {
      comp.title = `${anchors.map((a) => a.name).join(" & ")} family`;
    }
    comp.sortKey = anchors[0].name;
    components.push(comp);
  }

  components.sort((a, b) => collator.compare(a.sortKey, b.sortKey));

  // Aggregate unique sources across all statements for the section's source ledger.
  const sourceMap = new Map();
  for (const link of links) {
    for (const src of link.sources) {
      let entry = sourceMap.get(src.id);
      if (!entry) {
        entry = { id: src.id, label: src.label, statements: 0 };
        sourceMap.set(src.id, entry);
      }
      entry.statements += 1;
    }
  }
  const sources = [...sourceMap.values()].sort((a, b) => b.statements - a.statements || collator.compare(a.label, b.label));

  return { families: components, sources };
}

/** Solve generation rows and horizontal X coordinates for one family component. */
function layoutFamily(comp) {
  // 1. Solve generation levels (0 = oldest at top).
  const strictEdges = new Map(comp.people.map((p) => [p.id, []]));
  const weakEdges = new Map(comp.people.map((p) => [p.id, []]));
  const addConstraint = (map, u, v, delta) => {
    map.get(u)?.push({ to: v, delta });
    map.get(v)?.push({ to: u, delta: -delta });
  };
  for (const e of comp.parentOf) addConstraint(strictEdges, e.parent, e.child, 1);
  for (const e of comp.grandparentOf) addConstraint(strictEdges, e.gp, e.gc, 2);
  for (const e of comp.auntUncleOf) addConstraint(strictEdges, e.elder, e.younger, 1);
  for (const e of comp.partners) addConstraint(strictEdges, e.a, e.b, 0);
  for (const e of comp.siblings) addConstraint(strictEdges, e.a, e.b, 0);
  for (const e of comp.otherRelative) addConstraint(weakEdges, e.a, e.b, 0);

  const gen = new Map();
  const startId = comp.people[0].id;
  gen.set(startId, 0);

  // Relax along strict edges first, then fall back to weak (unspecified relative) edges.
  let progressed = true;
  while (progressed) {
    progressed = false;
    const queue = [...gen.keys()];
    while (queue.length) {
      const u = queue.shift();
      for (const { to, delta } of strictEdges.get(u) || []) {
        if (!gen.has(to)) {
          gen.set(to, gen.get(u) + delta);
          queue.push(to);
          progressed = true;
        }
      }
    }
    for (const [u, g] of [...gen.entries()]) {
      for (const { to, delta } of weakEdges.get(u) || []) {
        if (!gen.has(to)) {
          gen.set(to, g + delta);
          progressed = true;
          break;
        }
      }
      if (progressed) break;
    }
  }
  for (const p of comp.people) {
    if (!gen.has(p.id)) gen.set(p.id, 0);
  }

  const minGen = Math.min(...gen.values());
  let maxGen = 0;
  for (const [id, g] of gen.entries()) {
    const norm = g - minGen;
    gen.set(id, norm);
    if (norm > maxGen) maxGen = norm;
  }

  // Lookups for layout heuristics.
  const parentsOf = new Map(comp.people.map((p) => [p.id, []]));
  const childrenOf = new Map(comp.people.map((p) => [p.id, []]));
  const auntsOf = new Map(comp.people.map((p) => [p.id, []]));
  const nephewsOf = new Map(comp.people.map((p) => [p.id, []]));
  const partnerOf = new Map();
  const lateralOf = new Map(comp.people.map((p) => [p.id, []]));

  for (const e of comp.parentOf) {
    parentsOf.get(e.child).push(e.parent);
    childrenOf.get(e.parent).push(e.child);
  }
  for (const e of comp.auntUncleOf) {
    auntsOf.get(e.younger).push(e.elder);
    nephewsOf.get(e.elder).push(e.younger);
  }
  for (const e of comp.partners) {
    partnerOf.set(e.a, e.b);
    partnerOf.set(e.b, e.a);
  }
  for (const e of comp.otherRelative) {
    lateralOf.get(e.a).push(e.b);
    lateralOf.get(e.b).push(e.a);
  }

  // Group nodes by generation row.
  const rows = Array.from({ length: maxGen + 1 }, () => []);
  for (const p of comp.people) rows[gen.get(p.id)].push(p.id);

  // Build horizontal units within a generation: partner pairs and adjacent lateral links stay grouped.
  function buildUnits(rowIds) {
    const inRow = new Set(rowIds);
    const used = new Set();
    const units = [];

    // 1. Partner pairs (plus any same-row lateral relative attached to one partner).
    for (const id of rowIds) {
      if (used.has(id)) continue;
      const partner = partnerOf.get(id);
      if (partner && inRow.has(partner) && !used.has(partner)) {
        const leftLat = lateralOf.get(id).filter((x) => inRow.has(x) && !used.has(x) && x !== partner);
        const rightLat = lateralOf.get(partner).filter((x) => inRow.has(x) && !used.has(x) && x !== id);

        let a = id;
        let b = partner;
        // Put the partner with parents on the left (or with a lateral link on the left, facing it).
        const aHasParent = parentsOf.get(a).length > 0;
        const bHasParent = parentsOf.get(b).length > 0;
        if (!aHasParent && bHasParent) {
          [a, b] = [b, a];
        } else if (aHasParent === bHasParent && !leftLat.length && rightLat.length) {
          [a, b] = [b, a];
        } else if (aHasParent === bHasParent && leftLat.length === rightLat.length) {
          if (collator.compare(comp.byId.get(a).name, comp.byId.get(b).name) > 0) [a, b] = [b, a];
        }

        const seq = [];
        const gaps = [];
        const aLat = lateralOf.get(a).filter((x) => inRow.has(x) && !used.has(x) && x !== b);
        const bLat = lateralOf.get(b).filter((x) => inRow.has(x) && !used.has(x) && x !== a);

        for (const lat of aLat) {
          seq.push(lat);
          gaps.push(LATERAL_GAP);
          used.add(lat);
        }
        seq.push(a);
        gaps.push(PARTNER_GAP);
        seq.push(b);
        used.add(a);
        used.add(b);
        for (const lat of bLat) {
          gaps.push(LATERAL_GAP);
          seq.push(lat);
          used.add(lat);
        }
        units.push({ ids: seq, gaps });
      }
    }

    // 2. Remaining standalone nodes (and any same-row lateral pairs without partners).
    const remaining = rowIds.filter((id) => !used.has(id)).sort((a, b) => collator.compare(comp.byId.get(a).name, comp.byId.get(b).name));
    for (const id of remaining) {
      if (used.has(id)) continue;
      used.add(id);
      const seq = [id];
      const gaps = [];
      for (const lat of lateralOf.get(id)) {
        if (inRow.has(lat) && !used.has(lat)) {
          used.add(lat);
          gaps.push(LATERAL_GAP);
          seq.push(lat);
        }
      }
      units.push({ ids: seq, gaps });
    }

    return units;
  }

  function unitWidth(unit) {
    return unit.ids.length * CARD_W + unit.gaps.reduce((sum, g) => sum + g, 0);
  }

  // Place a row's units from desired center-Xs without overlap.
  function placeRow(units, desiredCenter) {
    const items = units.map((unit) => {
      const w = unitWidth(unit);
      const target = desiredCenter(unit);
      return { unit, w, target, x: (target ?? 0) - w / 2 };
    });

    items.sort((a, b) => {
      if (a.target != null && b.target != null && Math.abs(a.target - b.target) > 0.5) {
        return a.target - b.target;
      }
      // Prefer direct parent units to the left of aunt-only units when targets tie.
      const aChild = a.unit.ids.some((id) => childrenOf.get(id).length > 0) ? 0 : 1;
      const bChild = b.unit.ids.some((id) => childrenOf.get(id).length > 0) ? 0 : 1;
      if (aChild !== bChild) return aChild - bChild;
      return collator.compare(comp.byId.get(a.unit.ids[0]).name, comp.byId.get(b.unit.ids[0]).name);
    });

    // If no targets exist (anchor row), lay out sequentially from 0.
    if (items.every((item) => item.target == null)) {
      let cursor = 0;
      for (const item of items) {
        item.x = cursor;
        cursor += item.w + COL_GAP;
      }
    } else {
      // Push right to resolve overlaps.
      for (let i = 1; i < items.length; i++) {
        const minX = items[i - 1].x + items[i - 1].w + COL_GAP;
        if (items[i].x < minX) items[i].x = minX;
      }
      // If a single centered block drifted slightly, keep exact alignment for the first anchored item.
      if (items.length === 1 && items[0].target != null) {
        items[0].x = items[0].target - items[0].w / 2;
      }
    }

    for (const item of items) {
      let cx = item.x;
      item.unit.ids.forEach((id, idx) => {
        xPos.set(id, cx);
        cx += CARD_W + (item.unit.gaps[idx] || 0);
      });
    }
  }

  // Pick the widest row as anchor, preferring rows with partner pairs on ties so
  // parents align directly above the specific partner they belong to.
  const rowScore = (g) => {
    const inRow = new Set(rows[g]);
    let paired = 0;
    for (const id of rows[g]) {
      const p = partnerOf.get(id);
      if (p && inRow.has(p)) paired += 1;
    }
    return rows[g].length * 10 + paired;
  };
  let anchorGen = 0;
  for (let g = 1; g <= maxGen; g++) {
    if (rowScore(g) > rowScore(anchorGen)) anchorGen = g;
  }

  const xPos = new Map();
  const centerOf = (id) => xPos.get(id) + CARD_W / 2;

  placeRow(buildUnits(rows[anchorGen]), () => null);

  // Propagate upward from anchorGen - 1 to 0.
  for (let g = anchorGen - 1; g >= 0; g--) {
    placeRow(buildUnits(rows[g]), (unit) => {
      const below = [];
      for (const id of unit.ids) {
        for (const c of childrenOf.get(id)) if (xPos.has(c)) below.push(centerOf(c));
        for (const n of nephewsOf.get(id)) if (xPos.has(n)) below.push(centerOf(n));
      }
      if (!below.length) return null;
      return below.reduce((s, v) => s + v, 0) / below.length;
    });
  }

  // Propagate downward from anchorGen + 1 to maxGen.
  for (let g = anchorGen + 1; g <= maxGen; g++) {
    placeRow(buildUnits(rows[g]), (unit) => {
      const above = [];
      for (const id of unit.ids) {
        for (const p of parentsOf.get(id)) if (xPos.has(p)) above.push(centerOf(p));
        if (!above.length) {
          for (const a of auntsOf.get(id)) if (xPos.has(a)) above.push(centerOf(a));
        }
      }
      if (!above.length) return null;
      return above.reduce((s, v) => s + v, 0) / above.length;
    });
  }

  // Normalize X so leftmost card starts at PAD_X.
  const minX = Math.min(...xPos.values());
  let maxRight = 0;
  for (const [id, x] of xPos.entries()) {
    const shifted = Math.round(x - minX + PAD_X);
    xPos.set(id, shifted);
    if (shifted + CARD_W > maxRight) maxRight = shifted + CARD_W;
  }

  const maxCols = Math.max(...rows.map((r) => r.length));

  return {
    gen,
    rows,
    xPos,
    parentsOf,
    childrenOf,
    auntsOf,
    partnerOf,
    width: maxRight + PAD_X,
    generations: maxGen + 1,
    maxCols,
  };
}

/** Check whether a grandparent -> grandchild edge is already represented by a 2-step parent path. */
function isCoveredGrandparent(comp, gp, gc) {
  for (const e1 of comp.parentOf) {
    if (e1.parent !== gp) continue;
    for (const e2 of comp.parentOf) {
      if (e2.parent === e1.child && e2.child === gc) return true;
    }
  }
  return false;
}

/** Build the crisp SVG connector layer once card boxes have been measured in the DOM. */
function drawConnectors(svg, comp, layout, boxes, selectedId) {
  svg.replaceChildren();

  const isHighlighted = (ids) => selectedId && ids.includes(selectedId);
  const strokeFor = (ids, muted = false) => {
    if (!selectedId) return muted ? "#5f5f5f" : "#111";
    return isHighlighted(ids) ? "#111" : "#c8c8c8";
  };
  const widthFor = (ids, base = 1.5) => (isHighlighted(ids) ? base + 0.75 : base);

  const labelPill = (x, y, text, ids) => {
    const g = svgEl("g", { class: "tree-edge-label" });
    const w = Math.max(38, text.length * 6.5 + 10);
    g.append(
      svgEl("rect", {
        x: x - w / 2,
        y: y - 8,
        width: w,
        height: 16,
        fill: "#fff",
      }),
      svgEl(
        "text",
        {
          x,
          y: y + 3.5,
          "text-anchor": "middle",
          fill: selectedId && !isHighlighted(ids) ? "#a8a8a8" : "#5f5f5f",
          "font-family": "ui-monospace, 'SF Mono', Menlo, Consolas, monospace",
          "font-size": "10",
        },
        text,
      ),
    );
    svg.append(g);
  };

  // 1. Life partners (double horizontal bar).
  const partnerAnchor = new Map(); // pairKey -> { x, y }
  for (const e of comp.partners) {
    const ba = boxes.get(e.a);
    const bb = boxes.get(e.b);
    if (!ba || !bb) continue;
    const [left, right] = ba.x < bb.x ? [ba, bb] : [bb, ba];
    const x1 = left.x + left.w;
    const x2 = right.x;
    const cy = Math.round((left.cy + right.cy) / 2);
    const ids = [e.a, e.b];
    const stroke = strokeFor(ids);
    const sw = widthFor(ids, 1.4);

    svg.append(
      svgEl("line", { x1, y1: cy - 2.5, x2, y2: cy - 2.5, stroke, "stroke-width": sw }),
      svgEl("line", { x1, y1: cy + 2.5, x2, y2: cy + 2.5, stroke, "stroke-width": sw }),
    );
    partnerAnchor.set(pairKey(e.a, e.b), { x: Math.round((x1 + x2) / 2), y: cy + 2.5 });
  }

  // 2. Parent -> Child groups (solid orthogonal stems and sibling brackets).
  const childGroups = new Map();
  for (const p of comp.people) {
    const parents = [...layout.parentsOf.get(p.id)].sort();
    if (!parents.length) continue;
    const key = parents.join("|");
    let group = childGroups.get(key);
    if (!group) {
      group = { parents, children: [] };
      childGroups.set(key, group);
    }
    group.children.push(p.id);
  }

  for (const { parents, children } of childGroups.values()) {
    let startX;
    let startY;
    if (parents.length === 2 && partnerAnchor.has(pairKey(parents[0], parents[1]))) {
      const anchor = partnerAnchor.get(pairKey(parents[0], parents[1]));
      startX = anchor.x;
      startY = anchor.y;
    } else if (parents.length === 1) {
      const bp = boxes.get(parents[0]);
      startX = Math.round(bp.cx);
      startY = bp.y + bp.h;
    } else {
      const bps = parents.map((id) => boxes.get(id));
      startX = Math.round(bps.reduce((s, b) => s + b.cx, 0) / bps.length);
      startY = Math.max(...bps.map((b) => b.y + b.h));
    }

    const childBoxes = children.map((id) => ({ id, box: boxes.get(id) })).sort((a, b) => a.box.cx - b.box.cx);
    const minChildTop = Math.min(...childBoxes.map((c) => c.box.y));
    const midY = Math.round(minChildTop - ROW_GAP * 0.44);
    const ids = [...parents, ...children];
    const stroke = strokeFor(ids);
    const sw = widthFor(ids, 1.5);

    if (childBoxes.length === 1) {
      const { box } = childBoxes[0];
      const endX = Math.round(box.cx);
      const d =
        Math.abs(startX - endX) <= 2
          ? `M ${startX} ${startY} V ${box.y}`
          : `M ${startX} ${startY} V ${midY} H ${endX} V ${box.y}`;
      svg.append(svgEl("path", { d, fill: "none", stroke, "stroke-width": sw }));
    } else {
      const leftX = Math.round(childBoxes[0].box.cx);
      const rightX = Math.round(childBoxes[childBoxes.length - 1].box.cx);
      svg.append(svgEl("path", { d: `M ${startX} ${startY} V ${midY}`, fill: "none", stroke, "stroke-width": sw }));
      svg.append(svgEl("path", { d: `M ${leftX} ${midY} H ${rightX}`, fill: "none", stroke, "stroke-width": sw }));
      for (const { id, box } of childBoxes) {
        const cx = Math.round(box.cx);
        const branchIds = [...parents, id];
        svg.append(
          svgEl("path", {
            d: `M ${cx} ${midY} V ${box.y}`,
            fill: "none",
            stroke: strokeFor(branchIds),
            "stroke-width": widthFor(branchIds, 1.5),
          }),
        );
      }
    }
  }

  // 3. Uncovered direct grandparent links (only drawn if no parent chain connects them).
  for (const e of comp.grandparentOf) {
    if (isCoveredGrandparent(comp, e.gp, e.gc)) continue;
    const bgp = boxes.get(e.gp);
    const bgc = boxes.get(e.gc);
    if (!bgp || !bgc) continue;
    const ids = [e.gp, e.gc];
    const midY = Math.round((bgp.y + bgp.h + bgc.y) / 2);
    svg.append(
      svgEl("path", {
        d: `M ${Math.round(bgp.cx)} ${bgp.y + bgp.h} V ${midY} H ${Math.round(bgc.cx)} V ${bgc.y}`,
        fill: "none",
        stroke: strokeFor(ids, true),
        "stroke-width": widthFor(ids, 1.3),
        "stroke-dasharray": "5 3",
      }),
    );
  }

  // 4. Siblings who do not share a recorded parent (draw a subtle sibling bracket).
  for (const e of comp.siblings) {
    const pa = layout.parentsOf.get(e.a);
    const pb = layout.parentsOf.get(e.b);
    const sharedParent = pa.some((p) => pb.includes(p));
    if (sharedParent) continue;
    const ba = boxes.get(e.a);
    const bb = boxes.get(e.b);
    if (!ba || !bb) continue;
    const ids = [e.a, e.b];
    const topY = Math.min(ba.y, bb.y) - 18;
    svg.append(
      svgEl("path", {
        d: `M ${Math.round(ba.cx)} ${ba.y} V ${topY} H ${Math.round(bb.cx)} V ${bb.y}`,
        fill: "none",
        stroke: strokeFor(ids),
        "stroke-width": widthFor(ids, 1.4),
      }),
    );
  }

  // 5. Aunt / Uncle -> Nephew / Niece (dashed collateral branch).
  const byElder = new Map();
  for (const e of comp.auntUncleOf) {
    let group = byElder.get(e.elder);
    if (!group) {
      group = { elder: e.elder, label: e.label || "aunt", targets: [] };
      byElder.set(e.elder, group);
    }
    group.targets.push(e.younger);
  }

  for (const { elder, label, targets } of byElder.values()) {
    const be = boxes.get(elder);
    if (!be) continue;
    const targetEntries = targets
      .map((id) => {
        const box = boxes.get(id);
        // Offset entry point away from top-center if this person already has a solid parent line.
        const hasParent = layout.parentsOf.get(id).length > 0;
        let entryX = Math.round(box.cx);
        if (hasParent) {
          entryX = Math.round(box.x + (be.cx > box.cx ? box.w * 0.78 : box.w * 0.22));
        }
        return { id, box, entryX };
      })
      .sort((a, b) => a.entryX - b.entryX);

    const busY = Math.round(Math.min(...targetEntries.map((t) => t.box.y)) - 22);
    const startX = Math.round(be.cx);
    const allIds = [elder, ...targets];
    const stroke = strokeFor(allIds, true);
    const sw = widthFor(allIds, 1.3);

    svg.append(
      svgEl("path", {
        d: `M ${startX} ${be.y + be.h} V ${busY}`,
        fill: "none",
        stroke,
        "stroke-width": sw,
        "stroke-dasharray": "4 3",
      }),
    );

    const spanLeft = Math.min(startX, targetEntries[0].entryX);
    const spanRight = Math.max(startX, targetEntries[targetEntries.length - 1].entryX);
    if (spanRight - spanLeft > 2) {
      svg.append(
        svgEl("path", {
          d: `M ${spanLeft} ${busY} H ${spanRight}`,
          fill: "none",
          stroke,
          "stroke-width": sw,
          "stroke-dasharray": "4 3",
        }),
      );
    }

    for (const t of targetEntries) {
      const branchIds = [elder, t.id];
      svg.append(
        svgEl("path", {
          d: `M ${t.entryX} ${busY} V ${t.box.y}`,
          fill: "none",
          stroke: strokeFor(branchIds, true),
          "stroke-width": widthFor(branchIds, 1.3),
          "stroke-dasharray": "4 3",
        }),
      );
    }

    const labelX = Math.round((spanLeft + spanRight) / 2);
    labelPill(labelX, busY, label, allIds);
  }

  // 6. Other / unspecified relatives (e.g., Alvin Battiste <-> Edward "Kid" Jordan).
  for (const e of comp.otherRelative) {
    const ba = boxes.get(e.a);
    const bb = boxes.get(e.b);
    if (!ba || !bb) continue;
    const [left, right] = ba.x < bb.x ? [ba, bb] : [bb, ba];
    const ids = [e.a, e.b];
    const stroke = strokeFor(ids, true);
    const sw = widthFor(ids, 1.3);

    if (Math.abs(left.cy - right.cy) < 20) {
      const x1 = left.x + left.w;
      const x2 = right.x;
      const cy = Math.round((left.cy + right.cy) / 2);
      svg.append(
        svgEl("line", {
          x1,
          y1: cy,
          x2,
          y2: cy,
          stroke,
          "stroke-width": sw,
          "stroke-dasharray": "4 3",
        }),
      );
      svg.append(
        svgEl(
          "text",
          {
            x: Math.round((x1 + x2) / 2),
            y: cy - 7,
            "text-anchor": "middle",
            fill: selectedId && !isHighlighted(ids) ? "#a8a8a8" : "#5f5f5f",
            "font-family": "ui-monospace, 'SF Mono', Menlo, Consolas, monospace",
            "font-size": "10",
          },
          e.label || "relative",
        ),
      );
    } else {
      const midY = Math.round((left.cy + right.cy) / 2);
      svg.append(
        svgEl("path", {
          d: `M ${Math.round(left.cx)} ${left.y + left.h} V ${midY} H ${Math.round(right.cx)} V ${right.y}`,
          fill: "none",
          stroke,
          "stroke-width": sw,
          "stroke-dasharray": "3 3",
        }),
      );
      labelPill(Math.round((left.cx + right.cx) / 2), midY, e.label || "relative", ids);
    }
  }
}

/** Build the detail panel shown beneath a tree when a person is selected. */
function buildDetailPanel(comp, person, { onClose, onSelectPerson, onShowOnMap, canShowOnMap }) {
  const statements = (comp.statementsByPerson.get(person.id) || [])
    .slice()
    .sort((a, b) => collator.compare(a.relation || "zzz", b.relation || "zzz") || collator.compare(comp.byId.get(a.relative)?.name || "", comp.byId.get(b.relative)?.name || ""));

  const roleSummary = person.local496
    ? "Local 496 directory member"
    : person.instruments.length
      ? "Added from family research (not on union list) · musician / singer"
      : "Added from family research (not on union list) · non-musician";

  const actionLinks = [
    h("a", { class: "link", href: ITEM_URL + person.id, target: "_blank", rel: "noopener noreferrer" }, `Wikibase (${person.id}) ↗`),
    person.wikidata && h("a", { class: "link", href: WIKIDATA_URL + person.wikidata, target: "_blank", rel: "noopener noreferrer" }, `Wikidata ↗`),
    canShowOnMap && canShowOnMap(person.id) && h("button", { class: "link", type: "button", onclick: () => onShowOnMap(person.id) }, "Show on map"),
  ].filter(Boolean);

  return h(
    "div",
    { class: "tree-detail", role: "region", "aria-label": `Details for ${person.name}` },
    h("button", { class: "close", type: "button", "aria-label": "Close details", onclick: onClose }, "×"),
    h(
      "div",
      { class: "tree-detail-head" },
      h("h4", {}, person.name),
      h(
        "p",
        { class: "member-meta" },
        [roleSummary, person.instruments.join(", "), person.dates].filter(Boolean).join(" · "),
      ),
      person.description && h("p", { class: "tree-detail-desc" }, person.description),
      h("div", { class: "member-links" }, actionLinks),
    ),
    statements.length > 0 &&
      h(
        "div",
        { class: "tree-detail-relations" },
        h("p", { class: "tree-detail-label" }, "Recorded relations & sources"),
        h(
          "ul",
          {},
          statements.map((st) => {
            const relPerson = comp.byId.get(st.relative);
            const relLabel = st.relation
              ? st.relation[0].toUpperCase() + st.relation.slice(1)
              : "Relative (unspecified)";
            return h(
              "li",
              {},
              h(
                "span",
                { class: "tree-rel-line" },
                h("strong", {}, `${relLabel}: `),
                relPerson
                  ? h(
                      "button",
                      { class: "link tree-rel-jump", type: "button", onclick: () => onSelectPerson(relPerson.id) },
                      relPerson.name,
                    )
                  : st.relative,
              ),
              st.sources.length > 0 &&
                h(
                  "span",
                  { class: "tree-rel-sources" },
                  st.sources.flatMap((src, i) => [
                    i > 0 ? " · " : null,
                    h(
                      "a",
                      { href: ITEM_URL + src.id, target: "_blank", rel: "noopener noreferrer" },
                      src.label,
                    ),
                    src.page ? ` (p. ${src.page})` : null,
                  ]),
                ),
            );
          }),
        ),
      ),
  );
}

/** Render one family tree card and return a controller so its SVG lines can be refreshed. */
function renderFamilyCard(comp, layout, span, { onShowOnMap, canShowOnMap }) {
  let selectedId = null;

  const spanClass = `span-${span}`;

  const detailHost = h("div", { class: "tree-detail-host", hidden: true });
  const svg = svgEl("svg", { class: "tree-lines", "aria-hidden": "true" });
  const canvas = h("div", { class: "tree-canvas", style: `width:${layout.width}px;` }, svg);
  const stage = h("div", { class: "tree-stage" }, canvas);
  const scroll = h("div", { class: "tree-scroll" }, stage);

  const cards = new Map();
  const boxes = new Map();

  function selectPerson(id) {
    selectedId = selectedId === id ? null : id;
    for (const [pid, btn] of cards.entries()) {
      const isSelected = pid === selectedId;
      btn.classList.toggle("is-selected", isSelected);
      btn.setAttribute("aria-pressed", String(isSelected));
    }
    drawConnectors(svg, comp, layout, boxes, selectedId);

    if (selectedId) {
      const person = comp.byId.get(selectedId);
      detailHost.replaceChildren(
        buildDetailPanel(comp, person, {
          onClose: () => selectPerson(selectedId),
          onSelectPerson: (nextId) => {
            selectedId = null;
            selectPerson(nextId);
          },
          onShowOnMap,
          canShowOnMap,
        }),
      );
      detailHost.hidden = false;
    } else {
      detailHost.replaceChildren();
      detailHost.hidden = true;
    }
  }

  for (const person of comp.people) {
    const roleClass = person.local496
      ? "is-member"
      : person.instruments.length
        ? "is-musician"
        : "is-connector";

    const thumb = person.thumb
      ? (() => {
          const img = h("img", { src: person.thumb, alt: "", loading: "lazy", decoding: "async" });
          const wrap = h("span", { class: "tree-avatar", "aria-hidden": "true" }, img);
          img.addEventListener("error", () => wrap.remove());
          return wrap;
        })()
      : null;

    const instrumentLine = person.instruments.length
      ? person.instruments.join(", ")
      : person.local496
        ? ""
        : "no instrument recorded";

    const btn = h(
      "button",
      {
        type: "button",
        class: `tree-node ${roleClass}`,
        style: `left:${layout.xPos.get(person.id)}px;width:${CARD_W}px;`,
        "aria-pressed": "false",
        onclick: () => selectPerson(person.id),
      },
      h(
        "span",
        { class: "tree-node-top" },
        thumb,
        h(
          "span",
          { class: "tree-node-head" },
          person.local496 && h("span", { class: "tree-badge" }, "Local 496"),
          h("span", { class: "tree-node-name" }, person.name),
        ),
      ),
      (instrumentLine || person.dates) &&
        h(
          "span",
          { class: "tree-node-meta" },
          instrumentLine && h("span", { class: "tree-meta-item" }, instrumentLine),
          person.dates && h("span", { class: "tree-meta-dates" }, person.dates),
        ),
    );

    cards.set(person.id, btn);
    canvas.append(btn);
  }

  const genWord = layout.generations === 1 ? "generation" : "generations";
  const article = h(
    "article",
    { class: `family-card ${spanClass}` },
    h(
      "header",
      { class: "family-head" },
      h("h3", {}, comp.title),
      h("p", { class: "note" }, `${layout.generations} ${genWord} · ${comp.people.length} people`),
    ),
    scroll,
    detailHost,
  );

  let totalH = 120;

  // Scale gently to fit the card width without a scrollbar whenever legible (>= 0.72).
  function fitToBox() {
    const avail = scroll.clientWidth - 8;
    const scale = avail > 0 && layout.width > avail ? Math.max(0.72, avail / layout.width) : 1;
    stage.style.width = `${Math.round(layout.width * scale)}px`;
    stage.style.height = `${Math.round(totalH * scale)}px`;
    canvas.style.transform = scale < 0.999 ? `scale(${scale})` : "";
  }

  // Measure rendered card heights and lock exact Y positions + SVG connector coordinates.
  function measureAndDraw() {
    canvas.style.transform = "";
    const rowY = [];
    let y = PAD_Y;
    for (let g = 0; g < layout.rows.length; g++) {
      rowY[g] = y;
      let maxH = 0;
      for (const id of layout.rows[g]) {
        const el = cards.get(id);
        const hPx = el ? Math.ceil(el.offsetHeight) : 80;
        if (hPx > maxH) maxH = hPx;
      }
      for (const id of layout.rows[g]) {
        const el = cards.get(id);
        const hPx = el ? Math.ceil(el.offsetHeight) : 80;
        const top = Math.round(y + (maxH - hPx) / 2);
        el.style.top = `${top}px`;
        const x = layout.xPos.get(id);
        boxes.set(id, { x, y: top, w: CARD_W, h: hPx, cx: x + CARD_W / 2, cy: top + hPx / 2 });
      }
      y += maxH + ROW_GAP;
    }

    totalH = Math.max(120, y - ROW_GAP + PAD_Y);
    canvas.style.height = `${totalH}px`;
    svg.setAttribute("viewBox", `0 0 ${layout.width} ${totalH}`);
    svg.setAttribute("width", String(layout.width));
    svg.setAttribute("height", String(totalH));
    drawConnectors(svg, comp, layout, boxes, selectedId);
    fitToBox();
  }

  if (typeof ResizeObserver !== "undefined") {
    new ResizeObserver(fitToBox).observe(scroll);
  }

  return { article, measureAndDraw };
}

/** Order cards into balanced 12-column rows so DOM order matches visual order without gaps. */
function packGridOrder(entries) {
  const remaining = [...entries];
  const ordered = [];
  while (remaining.length) {
    const first = remaining.shift();
    ordered.push(first);
    let space = 12 - first.span;
    while (space > 0) {
      const idx = remaining.findIndex((item) => item.span <= space);
      if (idx === -1) break;
      const [next] = remaining.splice(idx, 1);
      ordered.push(next);
      space -= next.span;
    }
  }
  return ordered;
}

/** Render all discovered family trees and the cited sources disclosure into a root container. */
export function renderFamilies(root, data, options = {}) {
  const { families, sources } = buildFamilies(data.people, data.links);
  const laidOut = families.map((comp) => {
    const layout = layoutFamily(comp);
    const span = layout.maxCols >= 4 ? 12 : layout.maxCols === 3 ? 8 : layout.maxCols === 2 ? 6 : 4;
    return { comp, layout, span };
  });

  const grid = h("div", { class: "family-grid" });
  const controllers = [];

  for (const { comp, layout, span } of packGridOrder(laidOut)) {
    const ctrl = renderFamilyCard(comp, layout, span, options);
    controllers.push(ctrl);
    grid.append(ctrl.article);
  }

  const sourcesList =
    sources.length > 0 &&
    h(
      "details",
      { class: "family-sources" },
      h("summary", {}, `Sources & research notes (${sources.length} cited documents)`),
      h(
        "div",
        { class: "family-sources-body" },
        h(
          "p",
          {},
          "Each tree stands alone because no source connects the four families to one another. A sixth Local 496 member with the surname, ",
          h("a", { href: ITEM_URL + "Q20974", target: "_blank", rel: "noopener noreferrer" }, "Joseph Q. Battiste"),
          ", has no recorded relatives in the Wikibase.",
        ),
        h(
          "p",
          {},
          "Evidence cautions: instruments for the older generation (Edgar Batiste’s clarinet, Scipio Baptiste’s double bass, and William “Alsam” Battiste’s banjo) rest on the Semantic Lab’s unpublished 2017 research data alone. Felicia Baptiste Boykins is recorded as an aunt per both 1961–1962 death notices, and unstated links (such as Edith Chatters Batiste as Maynard Batiste’s mother) are intentionally omitted.",
        ),
        h(
          "ol",
          { class: "source-list" },
          sources.map((src) =>
            h(
              "li",
              {},
              h("a", { href: ITEM_URL + src.id, target: "_blank", rel: "noopener noreferrer" }, src.label),
              h("span", { class: "note" }, ` (${src.id})`),
            ),
          ),
        ),
      ),
    );

  root.replaceChildren(grid, sourcesList);

  const redrawAll = () => {
    for (const ctrl of controllers) ctrl.measureAndDraw();
  };
  redrawAll();
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(redrawAll);
  }

  return { familyCount: families.length, peopleCount: data.people.length, sourceCount: sources.length };
}
