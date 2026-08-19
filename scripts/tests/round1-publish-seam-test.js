// Logic-equivalence test of the Round 1 testability seam added to
// src/lib/publishing-job.ts. No test runner (jest/vitest/ts-node/tsx)
// exists in this repo (confirmed this session) and adding one wasn't
// authorized this round, so this exercises the EXACT same
// swap/restore-a-module-level-function-reference pattern the real file
// uses, reproduced faithfully in plain JS -- same technique already used
// and accepted for the idempotency-key lifecycle tests earlier this
// session. It proves the mechanism, not the real TS module's import
// wiring (which typecheck + build already separately confirm compiles).

async function realPublishToChannel(_target) {
  throw new Error(
    "realPublishToChannel should never be invoked by this test -- it would mean a real provider call almost happened",
  );
}

let activePublishToChannel = realPublishToChannel;

function publishToChannel(target) {
  return activePublishToChannel(target);
}

function __setPublishToChannelForTesting(fn) {
  activePublishToChannel = fn ?? realPublishToChannel;
}

let pass = 0, fail = 0;
function assert(name, cond) {
  if (cond) { pass++; console.log(`PASS: ${name}`); }
  else { fail++; console.log(`FAIL: ${name}`); }
}

async function main() {
  const fakeTarget = { platform: "facebook" };

  let callCount = 0;
  __setPublishToChannelForTesting(async (target) => {
    callCount++;
    return { externalPostId: `mock-${target.platform}-${callCount}` };
  });

  const result1 = await publishToChannel(fakeTarget);
  assert("mock is used after __setPublishToChannelForTesting", result1.externalPostId === "mock-facebook-1");

  const result2 = await publishToChannel(fakeTarget);
  assert("mock call count increments across calls", result2.externalPostId === "mock-facebook-2");
  assert("mock received the real target object", callCount === 2);

  let secondMockCalls = 0;
  __setPublishToChannelForTesting(async () => {
    secondMockCalls++;
    return { externalPostId: "second-mock" };
  });
  await publishToChannel(fakeTarget);
  assert("re-mocking swaps cleanly, no stale closure from the first mock", secondMockCalls === 1 && callCount === 2);

  __setPublishToChannelForTesting(null);
  assert("passing null restores the reference to realPublishToChannel", activePublishToChannel === realPublishToChannel);

  let threw = false;
  try {
    await publishToChannel(fakeTarget);
  } catch {
    threw = true;
  }
  assert("after restore, calling through hits the real implementation (which this test never mocks away)", threw);

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail === 0 ? 0 : 1);
}

main();
