import {test} from 'node:test';
import assert from 'node:assert/strict';
import {normalizeZoom,effectVisual} from '../app/appearance.js';
import {normalizeWorkspace} from '../app/workflows.js';
import {effectTypes} from '../app/model.js';

test('Zoom preferences remain bounded and legacy performance view becomes Quick controls',()=>{
  assert.equal(normalizeZoom(undefined),75);assert.equal(normalizeZoom(NaN),75);
  assert.equal(normalizeZoom('150'),75);assert.equal(normalizeZoom(900),150);assert.equal(normalizeZoom(1),50);
  assert.equal(normalizeWorkspace({view:'performance',zoom:85}).view,'controls');
  assert.equal(normalizeWorkspace({zoom:85}).zoom,85);
});
test('Every documented effect type has a category icon; unknown types stay generic',()=>{
  for(const t of effectTypes)assert.notEqual(effectVisual(t.value).icon,'effect',t.label);
  assert.equal(effectVisual(undefined).label,'Waiting');assert.equal(effectVisual(999).icon,'effect');
  assert.equal(effectVisual(193).icon,'reverb');assert.equal(effectVisual(97).icon,'eq');
});
