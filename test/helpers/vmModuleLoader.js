// Load a source file in an isolated vm context with controlled dependencies.
//
// Tests pass the modules that are part of the tested boundary. Any other import
// is an inert stub that only throws when code actually uses it. This keeps a
// new import in a route or game module from breaking unrelated fixtures while
// still failing loudly if the tested path really depends on it.

const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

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
  const source = options.source || fs.readFileSync(filename, "utf8");
  const module = { exports: {} };
  const env = {
    NODE_ENV: "test",
    BOT_KEY: "unused-fixture-bot-key",
    ...(options.env || {}),
  };
  vm.runInNewContext(
    source,
    {
      module,
      exports: module.exports,
      Buffer,
      setTimeout,
      clearTimeout,
      setInterval,
      clearInterval,
      setImmediate,
      clearImmediate,
      process: { env },
      ...(options.globals || {}),
      require(name) {
        if (Object.hasOwn(dependencies, name)) return dependencies[name];
        return unexpectedDependency(relative, name);
      },
    },
    { filename }
  );
  return module.exports;
}

module.exports = { loadModule };
