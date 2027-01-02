// Load a real module with controlled direct dependencies.
//
// Tests pass the modules that are part of the tested boundary. Any other import
// is an inert stub that only throws when code actually uses it. This keeps a
// new import in a route or game module from breaking unrelated fixtures while
// still failing loudly if the tested path really depends on it.

const Module = require("node:module");
const path = require("node:path");

const root = path.resolve(__dirname, "../..");

function unexpectedDependency(relative, name) {
  function make(pathName) {
    const fail = () => {
      throw new Error(
        `Unexpected dependency ${relative}: ${pathName}. ` +
          "Add it to the fixture dependencies."
      );
    };
    const target = function () {};
    return new Proxy(target, {
      apply: fail,
      construct: fail,
      get(_target, property) {
        if (property === Symbol.toPrimitive) return fail;
        if (property === "then") return undefined;
        if (property === Symbol.toStringTag) return "UnexpectedDependency";
        return make(`${pathName}.${String(property)}`);
      },
    });
  }
  return make(name);
}

function loadModule(relative, dependencies = {}, options = {}) {
  const filename = path.resolve(root, relative);
  delete require.cache[filename];

  const originalLoad = Module._load;
  Module._load = function (request, parent, isMain) {
    if (parent && parent.filename === filename) {
      if (Object.hasOwn(dependencies, request)) return dependencies[request];
      if (options.missing === "empty") return {};
      if (options.passthrough) return originalLoad.apply(this, arguments);
      return unexpectedDependency(relative, request);
    }
    return originalLoad.apply(this, arguments);
  };
  try {
    return require(filename);
  } finally {
    Module._load = originalLoad;
  }
}

module.exports = { loadModule };
