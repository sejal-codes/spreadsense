import { runSelfTest } from '../src/lib/simulator';

const passed = runSelfTest();
if (!passed) {
  console.error('Self-test FAILED');
  process.exit(1);
}
console.log('Self-test PASSED');
process.exit(0);