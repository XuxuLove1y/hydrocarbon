(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.VModelEngine = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  function blockText(block) {
    if (!block) return "";
    if (block.kind === "status") {
      return (block.title || "") + (block.text || "");
    }
    return block.text || "";
  }

  function countChars(blocks) {
    return blocks.reduce((sum, block) => sum + blockText(block).length, 0);
  }

  function makePage(blocks, height, maxHeight) {
    return {
      blocks: blocks.slice(),
      chars: countChars(blocks),
      height: height,
      oversized: height > maxHeight
    };
  }

  /**
   * 按实际渲染高度分页。
   *
   * @param {Array} blocks
   * @param {(candidate: Array) => number} measure
   * @param {{maxHeight:number, maxChars?:number, minChars?:number}} options
   */
  function paginate(blocks, measure, options) {
    const maxHeight = options.maxHeight;
    const maxChars = options.maxChars || 360;
    const minChars = options.minChars || 0;
    const list = (blocks || []).filter(Boolean);
    const pages = [];
    let current = [];

    function flush() {
      if (!current.length) return;
      const height = measure(current);
      pages.push({
        blocks: current.slice(),
        chars: countChars(current),
        height,
        oversized: height > maxHeight
      });
      current = [];
    }

    for (let i = 0; i < list.length; i += 1) {
      const block = list[i];

      if (block.kind === "page-break") {
        flush();
        continue;
      }

      const candidate = current.concat(block);
      const candidateChars = countChars(candidate);
      const candidateHeight = measure(candidate);

      if (!current.length) {
        current = candidate;
        continue;
      }

      if (candidateHeight <= maxHeight && candidateChars <= maxChars) {
        current = candidate;
      } else {
        flush();
        current = [block];
      }
    }

    flush();
    return pages;
  }

  function pageText(page) {
    return page.blocks.map(blockText).join("\n");
  }

  return {
    paginate: paginate,
    countChars: countChars,
    blockText: blockText,
    pageText: pageText
  };
});
