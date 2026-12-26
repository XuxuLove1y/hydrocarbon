function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function sameSave(a, b) {
  return Boolean(a && b && a.id && b.id && a.id === b.id);
}

export function mergeSaveStores(localSaves, localTree, serverSaves, serverTree) {
  const localBranches = localTree?.branches || {};
  const serverBranches = serverTree?.branches || {};
  const rootId = serverTree?.rootId || localTree?.rootId || "root";
  const branches = clone(serverBranches);
  if (!branches[rootId]) branches[rootId] = { id: rootId, parentId: null, forkAt: 0, time: 0, label: "root", status: "active", children: [] };
  const localSavesByNode = new Map((Array.isArray(localSaves) ? localSaves : []).filter((item) => item?.nodeId).map((item) => [item.nodeId, item]));
  const serverSavesByNode = new Map((Array.isArray(serverSaves) ? serverSaves : []).filter((item) => item?.nodeId).map((item) => [item.nodeId, item]));
  const used = new Set(Object.keys(branches));
  const mapping = { [rootId]: rootId };
  const visiting = new Set();
  const uniqueId = (base) => {
    let id = base;
    let index = 2;
    while (used.has(id)) id = `${base}-${index++}`;
    used.add(id);
    return id;
  };
  const addLocalBranch = (id) => {
    if (mapping[id]) return mapping[id];
    if (visiting.has(id)) return id;
    visiting.add(id);
    const source = localBranches[id];
    if (!source) { mapping[id] = id; return id; }
    if (id === rootId) { mapping[id] = rootId; return rootId; }
    const mappedParent = source.parentId ? addLocalBranch(source.parentId) : null;
    const remote = branches[id];
    const localSave = localSavesByNode.get(id);
    const remoteSave = serverSavesByNode.get(id);
    const identical = Boolean(remote && localSave && remoteSave && sameSave(localSave, remoteSave));
    const preserveLocal = Boolean(remote && localSave && !identical);
    let targetId = id;
    if (preserveLocal) targetId = uniqueId(`branch-${id}-merge`);
    if (!remote) targetId = uniqueId(id);
    mapping[id] = targetId;
    if (!remote || preserveLocal) {
      branches[targetId] = {
        ...clone(source),
        id: targetId,
        parentId: mappedParent || null,
        children: []
      };
    }
    return targetId;
  };
  for (const id of Object.keys(localBranches)) addLocalBranch(id);
  for (const branch of Object.values(branches)) {
    branch.children = [];
    branch.parentId = branch.parentId ? (mapping[branch.parentId] || branch.parentId) : null;
    if (branch.parentId) {
      if (!branches[branch.parentId]) branches[branch.parentId] = { id: branch.parentId, parentId: null, forkAt: 0, time: 0, label: branch.parentId, status: "inactive", children: [] };
      branches[branch.parentId].children.push(branch.id);
    }
  }
  const mergedSaves = Array.isArray(serverSaves) ? clone(serverSaves) : [];
  const known = new Set(mergedSaves.map((item) => item?.nodeId).filter(Boolean));
  for (const item of Array.isArray(localSaves) ? localSaves : []) {
    const targetNode = item?.nodeId ? mapping[item.nodeId] || item.nodeId : item?.nodeId;
    if (targetNode && known.has(targetNode)) continue;
    const copy = clone(item);
    if (targetNode) copy.nodeId = targetNode;
    mergedSaves.push(copy);
    if (targetNode) known.add(targetNode);
  }
  return {
    saves: mergedSaves,
    tree: {
      rootId,
      currentId: serverTree?.currentId && branches[serverTree.currentId] ? serverTree.currentId : rootId,
      branches
    },
    mapping
  };
}
