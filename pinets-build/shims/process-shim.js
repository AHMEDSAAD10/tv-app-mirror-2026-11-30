// Browser / worker shim for Node's `process` global.
//
// The engine probes `process.versions.node` to detect a Node environment, and a
// debug trace once read `process.env`. A worker has no `process` at all, so an
// unguarded read threw and killed the compute worker. esbuild's `inject`
// replaces the free identifier with this object: the probes stay safe, nothing
// leaks onto `self`, and no branch takes the Node path.
export const process = {
  env: {},
  versions: {},
  platform: 'browser',
};