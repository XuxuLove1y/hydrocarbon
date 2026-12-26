import { clone } from "./utils.js";

function text(value, fallback = "") {
  return String(value ?? fallback).trim();
}

function worldData(world) {
  const copy = clone(world);
  delete copy.saveTree;
  return copy;
}

export function createSaveTree(rootId = "root", time = 0) {
  const root = text(rootId, "root");
  return {
    rootId: root,
    currentId: root,
    branches: {
      [root]: {
        id: root,
        parentId: null,
        forkAt: Number(time) || 0,
        time: Number(time) || 0,
        label: "root",
        status: "active",
        children: []
      }
    }
  };
}

export function ensureSaveTree(world, time = world?.time ?? 0) {
  if (!world || typeof world !== "object") throw new Error("world is required");
  if (!world.saveTree && world.timeTree) {
    world.saveTree = world.timeTree;
    delete world.timeTree;
  }
  if (!world.saveTree || typeof world.saveTree !== "object") {
    world.saveTree = createSaveTree("root", time);
  }
  const tree = world.saveTree;
  if (!tree.rootId) tree.rootId = "root";
  if (!tree.currentId) tree.currentId = tree.rootId;
  if (!tree.branches || typeof tree.branches !== "object") tree.branches = {};
  if (!tree.branches[tree.rootId]) {
    tree.branches[tree.rootId] = { id: tree.rootId, parentId: null, forkAt: Number(time) || 0, time: Number(time) || 0, label: "root", status: "active", children: [] };
  }
  if (!tree.branches[tree.currentId]) tree.currentId = tree.rootId;
  for (const branch of Object.values(tree.branches)) {
    if (!Array.isArray(branch.children)) branch.children = [];
  }
  // legacy single-chain saves without explicit times: backfill from saved events
  const legacy = Array.isArray(world.log) && world.log.length ? Math.max(...world.log.map((entry) => Number(entry.time) || 0)) : Number(time) || 0;
  for (const branch of Object.values(tree.branches)) {
    if (!Number.isFinite(branch.forkAt) || branch.forkAt === null) branch.forkAt = Number(time) || 0;
    if (!Number.isFinite(Number(branch.time))) branch.time = branch.state ? Number(branch.state.time) || branch.forkAt : legacy;
  }
  return tree;
}

export function syncSaveTree(world) {
  const tree = ensureSaveTree(world);
  const branch = tree.branches[tree.currentId];
  if (branch) branch.time = Number(world.time) || 0;
  return tree;
}

export function currentBranchId(world) {
  return ensureSaveTree(world).currentId;
}

export function currentBranch(world) {
  const tree = ensureSaveTree(world);
  return tree.branches[tree.currentId] || null;
}

export function getBranchPath(world, branchId = currentBranchId(world)) {
  const tree = ensureSaveTree(world);
  const path = [];
  let id = branchId;
  const seen = new Set();
  while (id && tree.branches[id] && !seen.has(id)) {
    seen.add(id);
    path.unshift(id);
    id = tree.branches[id].parentId;
  }
  return path;
}

function nextBranchId(tree) {
  let index = Object.keys(tree.branches).length + 1;
  while (tree.branches[`branch-${index}`]) index += 1;
  return `branch-${index}`;
}

export function forkBranch(world, options = {}) {
  syncSaveTree(world);
  const tree = ensureSaveTree(world);
  const parentId = text(options.from || tree.currentId);
  const parent = tree.branches[parentId];
  if (!parent) throw new Error("branch not found: " + parentId);
  const id = text(options.id) || nextBranchId(tree);
  if (tree.branches[id]) throw new Error("branch already exists: " + id);
  const sourceTime = Number(parent.time) || 0;
  const sourceState = parentId === tree.currentId ? worldData(world) : parent.state ? clone(parent.state) : null;
  if (!sourceState) throw new Error("branch state not available: " + parentId);
  if (parentId === tree.currentId) parent.state = worldData(world);
  const branch = {
    id,
    parentId,
    forkAt: sourceTime,
    time: sourceTime,
    label: text(options.label, id),
    status: "active",
    children: []
  };
  parent.children.push(id);
  tree.branches[id] = branch;
  if (options.activate !== false) {
    const treeCopy = world.saveTree;
    Object.assign(world, clone(sourceState));
    world.saveTree = treeCopy;
    tree.currentId = id;
    branch.time = Number(world.time) || sourceTime;
    branch.status = "active";
    if (parentId !== id) {
      const old = tree.branches[parentId];
      if (old) old.status = "inactive";
    }
  } else {
    branch.state = clone(sourceState);
    branch.status = "inactive";
  }
  return branch;
}

export function switchBranch(world, branchId) {
  const tree = ensureSaveTree(world);
  const target = tree.branches[text(branchId)];
  if (!target) throw new Error("branch not found: " + branchId);
  const currentId = tree.currentId;
  if (currentId === target.id) return target;
  const current = tree.branches[currentId];
  if (current) {
    current.time = Number(world.time) || 0;
    current.state = worldData(world);
    current.status = "inactive";
  }
  if (!target.state) throw new Error("branch state not available: " + target.id);
  const state = clone(target.state);
  const treeCopy = world.saveTree;
  Object.assign(world, state);
  world.saveTree = treeCopy;
  tree.currentId = target.id;
  target.time = Number(world.time) || target.time;
  target.status = "active";
  delete target.state;
  return target;
}

export function selectBranchPath(world, pathOrTarget) {
  const tree = ensureSaveTree(world);
  const path = Array.isArray(pathOrTarget)
    ? pathOrTarget.map((item) => text(item)).filter(Boolean)
    : getBranchPath(world, text(pathOrTarget || tree.currentId));
  if (!path.length) throw new Error("branch path is empty");
  if (path[0] !== tree.rootId) throw new Error("branch path must start at root: " + tree.rootId);
  for (let index = 1; index < path.length; index++) {
    const parent = tree.branches[path[index - 1]];
    const child = tree.branches[path[index]];
    if (!parent || !child) throw new Error("branch path contains missing node: " + path[index]);
    if (child.parentId !== parent.id) throw new Error("branch path is not contiguous at: " + path[index]);
  }
  return switchBranch(world, path[path.length - 1]);
}

export function assertSaveTree(world) {
  const tree = ensureSaveTree(world);
  const reasons = [];
  if (tree.currentId !== undefined && tree.branches[tree.currentId]) {
    const current = tree.branches[tree.currentId];
    if ((Number(world.time) || 0) < (Number(current.forkAt) || 0)) reasons.push("current time precedes fork time");
  }
  for (const [id, branch] of Object.entries(tree.branches)) {
    if (branch.id !== id) reasons.push("branch id mismatch: " + id);
    if (branch.parentId) {
      const parent = tree.branches[branch.parentId];
      if (!parent) reasons.push("missing parent: " + branch.parentId);
      else {
        if (!parent.children.includes(id)) reasons.push("parent does not list child: " + id);
        if (Number(branch.forkAt) < Number(parent.forkAt)) reasons.push("fork time precedes parent fork: " + id);
        if (Number(branch.time) < Number(branch.forkAt)) reasons.push("branch time precedes fork: " + id);
        if (branch.state && (Number(branch.state.time) || 0) < Number(branch.forkAt)) reasons.push("branch state time precedes fork: " + id);
      }
    }
    for (const childId of branch.children || []) {
      if (!tree.branches[childId]) reasons.push("missing child: " + childId);
      else if (tree.branches[childId].parentId !== id) reasons.push("child parent mismatch: " + childId);
    }
  }
  return { ok: reasons.length === 0, reasons };
}

export function branchState(world, branchId) {
  const tree = ensureSaveTree(world);
  return tree.branches[text(branchId)]?.state || null;
}


export function treeNodes(world) {
  const tree = ensureSaveTree(world);
  return Object.values(tree.branches)
    .map((branch) => ({
      id: branch.id,
      parentId: branch.parentId || "",
      forkAt: Number(branch.forkAt) || 0,
      time: branch.id === tree.currentId ? Number(world.time) || 0 : Number(branch.time) || Number(branch.state?.time) || Number(branch.forkAt) || 0,
      label: branch.label || branch.id,
      status: branch.status || "inactive",
      depth: getBranchPath(world, branch.id).length - 1
    }))
    .sort((a, b) => a.forkAt - b.forkAt || a.depth - b.depth || String(a.id).localeCompare(String(b.id)));
}

export function branchLabel(world, branchId) {
  const tree = ensureSaveTree(world);
  return tree.branches[branchId]?.label || branchId || "";
}

export function labelBranch(world, branchId, label) {
  const tree = ensureSaveTree(world);
  const branch = tree.branches[text(branchId) || tree.currentId];
  if (!branch) return null;
  branch.label = String(label || branch.label || branch.id).slice(0, 80);
  return branch;
}

export function forkFromNode(world, parentNodeId, options = {}) {
  syncSaveTree(world);
  const tree = ensureSaveTree(world);
  const parentNodeIdText = text(parentNodeId);
  if (parentNodeIdText === tree.currentId) {
    return forkBranch(world, options);
  }
  const parent = tree.branches[parentNodeIdText];
  if (!parent || !parent.state) throw new Error("branch state not available: " + parentNodeIdText);
  const id = text(options.id) || nextBranchId(tree);
  if (tree.branches[id]) throw new Error("branch already exists: " + id);
  const sourceTime = Number(parent.time) || Number(parent.state.time) || 0;
  const branch = {
    id,
    parentId: parent.id,
    forkAt: sourceTime,
    time: sourceTime,
    label: text(options.label, id),
    status: "inactive",
    children: [],
    state: clone(parent.state)
  };
  parent.children.push(id);
  tree.branches[id] = branch;
  return branch;
}
