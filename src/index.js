// Unified zero-dependency SDK entrypoint for Tactile Grip Lab.
// Re-exports all 28 core engines as a frozen namespace for Node.js & TypeScript consumers.
// DISCLAIMER: Read-only research software — not hardware-certified, no actuator write path.
'use strict';

const Grip = require('./grip');
const Input = require('./input');
const Lab = require('./lab');
const Monitor = require('./monitor');
const Sources = require('./sources');
const Wrench = require('./wrench');
const Incipient = require('./incipient');
const Fingerprint = require('./fingerprint');
const Hand = require('./hand');
const Physics = require('./physics');
const Compliance = require('./compliance');
const Pipeline = require('./pipeline');
const Manipulation = require('./manipulation');
const Texture = require('./texture');
const Bimanual = require('./bimanual');
const Semantic = require('./semantic');
const Health = require('./health');
const VisuoTactile = require('./visuotactile');
const Assembly = require('./assembly');
const Estimator = require('./estimator');
const Cable = require('./cable');
const Shield = require('./shield');
const Thermal = require('./thermal');
const Sim2Real = require('./sim2real');
const Exploration = require('./exploration');
const WorldModel = require('./worldmodel');
const Transfer = require('./transfer');
const Lifecycle = require('./lifecycle');

const VERSION = '0.4.0-dev';
const DISCLAIMER = 'read_only_research_framework_not_hardware_certified_no_actuator_write';

const ENGINES = Object.freeze([
  'Grip', 'Input', 'Lab', 'Monitor', 'Sources', 'Wrench',
  'Incipient', 'Fingerprint', 'Hand', 'Physics', 'Compliance',
  'Pipeline', 'Manipulation', 'Texture', 'Bimanual', 'Semantic',
  'Health', 'VisuoTactile', 'Assembly', 'Estimator', 'Cable', 'Shield', 'Thermal', 'Sim2Real', 'Exploration', 'WorldModel', 'Transfer', 'Lifecycle'
]);

function createPipeline(header, opts) {
  return new Pipeline.TactilePipeline(header, opts);
}

module.exports = Object.freeze({
  VERSION,
  DISCLAIMER,
  ENGINES,
  createPipeline,
  Grip,
  Input,
  Lab,
  Monitor,
  Sources,
  Wrench,
  Incipient,
  Fingerprint,
  Hand,
  Physics,
  Compliance,
  Pipeline,
  Manipulation,
  Texture,
  Bimanual,
  Semantic,
  Health,
  VisuoTactile,
  Assembly,
  Estimator,
  Cable,
  Shield,
  Thermal,
  Sim2Real,
  Exploration,
  WorldModel,
  Transfer,
  Lifecycle
});
