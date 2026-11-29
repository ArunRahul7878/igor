// Runs every registered test. Built by `pio test -e native` (Unity) and by scripts/firmware-test.sh (g++).
#include "../harness.h"

#ifdef IGOR_USE_UNITY
#include <unity.h>
void setUp() {}
void tearDown() {}
static void (*g_fn)() = nullptr;
static void runOne() {
  try {
    g_fn();
  } catch (const igt::Failure& f) {
    TEST_FAIL_MESSAGE(f.what());
  } catch (const std::exception& e) {
    TEST_FAIL_MESSAGE(e.what());
  }
}
int main() {
  UNITY_BEGIN();
  for (const igt::TestCase& t : igt::registry()) {
    g_fn = t.fn;
    UnityDefaultTestRun(runOne, t.name, __LINE__);
  }
  return UNITY_END();
}
#else
int main() {
  int failed = 0, passed = 0;
  for (const igt::TestCase& t : igt::registry()) {
    try {
      t.fn();
      passed++;
    } catch (const std::exception& e) {
      failed++;
      printf("FAIL %s\n  %s\n", t.name, e.what());
    }
  }
  printf("%d passed, %d failed, %d total\n", passed, failed, passed + failed);
  return failed == 0 ? 0 : 1;
}
#endif
