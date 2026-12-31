import { symlink } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { UserError } from '../src/errors.js';
import { checkTestSource } from '../src/project/test-checks.js';
import { checkTests, MAX_CHECK_FINDINGS, matchesClassFilter } from '../src/tools/check-tests.js';
import { createTempDir, removeTempDir, writeFiles } from './helpers/temp-project.js';

function checkKotlin(lines: string[], file = 'app/src/test/kotlin/p/SampleTest.kt') {
  return checkTestSource(lines.join('\n'), file, 'kotlin');
}

function checkJava(lines: string[], file = 'app/src/test/java/p/SampleTest.java') {
  return checkTestSource(lines.join('\n'), file, 'java');
}

describe('checkTestSource: no_assertion', () => {
  it('flags Kotlin @Test and @ParameterizedTest functions without assertions', () => {
    const findings = checkKotlin([
      'package p',
      'class SampleTest {',
      '    @Test',
      '    fun `calls only`() {',
      '        doWork()',
      '    }',
      '    @ParameterizedTest',
      '    fun `param without assert`(x: Int) {',
      '        compute(x)',
      '    }',
      '}',
    ]);

    expect(findings.map((f) => [f.kind, f.line, f.testName])).toEqual([
      ['no_assertion', 4, 'calls only'],
      ['no_assertion', 8, 'param without assert'],
    ]);
  });

  it('ignores comments and string literals containing assert', () => {
    const findings = checkKotlin([
      'class SampleTest {',
      '    @Test',
      '    fun `fake assert`() {',
      '        // assertEquals(1, 2)',
      '        val s = "assertTrue(false)"',
      '        println(s)',
      '    }',
      '}',
    ]);

    expect(findings.map((f) => f.kind)).toEqual(['no_assertion']);
  });

  it('follows same-file helpers transitively and guards against cycles', () => {
    const findings = checkKotlin([
      'class SampleTest {',
      '    @Test',
      '    fun `via helper`() {',
      '        stepOne()',
      '    }',
      '    @Test',
      '    fun `cyclic helpers`() {',
      '        cycleA()',
      '    }',
      '    @Test',
      '    fun `empty assert helper`() {',
      '        assertNothing()',
      '    }',
      '    private fun stepOne() = stepTwo()',
      '    private fun stepTwo() {',
      '        assertEquals(1, 1)',
      '    }',
      '    private fun cycleA() = cycleB()',
      '    private fun cycleB() = cycleA()',
      '    private fun assertNothing() {}',
      '}',
    ]);

    expect(findings.map((f) => [f.kind, f.testName])).toEqual([
      ['no_assertion', 'cyclic helpers'],
      ['no_assertion', 'empty assert helper'],
    ]);
  });

  it('recognizes assertions inside lambdas, expression bodies, MockK, Turbine, Kotest, and external helpers', () => {
    const findings = checkKotlin([
      'class SampleTest {',
      '    @Test',
      '    fun `runTest lambda`() = runTest {',
      '        flow.test {',
      '            awaitItem()',
      '        }',
      '    }',
      '    @Test',
      '    fun `mockk verify`() {',
      '        coVerify { repo.save() }',
      '    }',
      '    @Test',
      '    fun `kotest infix`() {',
      '        result shouldBe 42',
      '    }',
      '    @Test',
      '    fun `external assert helper`() {',
      '        verifyDomainInvariant(result)',
      '    }',
      '    @Test',
      '    fun `nested local function`() {',
      '        fun localCheck() { assertTrue(ready()) }',
      '        localCheck()',
      '    }',
      '    @Test',
      '    fun `kotlin test assertFailsWith`() {',
      '        assertFailsWith<IllegalStateException> { boom() }',
      '    }',
      '    @Test',
      '    fun `check precondition`() {',
      '        check(compute() > 0)',
      '    }',
      '    @Test(expected = IllegalArgumentException::class)',
      '    fun `junit4 expected`() {',
      '        parse("bad")',
      '    }',
      '}',
    ]);

    expect(findings).toEqual([]);
  });

  it('recognizes explicit nested generic type arguments on recognized calls', () => {
    const findings = checkKotlin([
      'class SampleTest {',
      '    @Test',
      '    fun `nested generic assertEquals`() {',
      '        assertEquals<Outcome<Status>>(expected, actual)',
      '    }',
      '    @Test',
      '    fun `deeply nested generic assertEquals`() {',
      '        assertEquals<Map<String, List<Int>>>(expected, actual)',
      '    }',
      '    @Test',
      '    fun `function type generic assertEquals`() {',
      '        assertEquals<(Int) -> String>(expected, actual)',
      '    }',
      '    @Test',
      '    fun `generic assertThat`() {',
      '        assertThat<List<String>>(items).isNotEmpty()',
      '    }',
      '    @Test',
      '    fun `generic non-assertion call`() {',
      '        doWork<Map<String, List<Int>>>(input)',
      '    }',
      '    @Test',
      '    fun `comparison is not a generic call`() {',
      '        if (a < b && c > (d)) {',
      '            doWork()',
      '        }',
      '    }',
      '}',
    ]);

    expect(findings.map((f) => [f.kind, f.testName])).toEqual([
      ['no_assertion', 'generic non-assertion call'],
      ['no_assertion', 'comparison is not a generic call'],
    ]);
  });

  it('recognizes Roborazzi, Paparazzi, and screenshot helpers without matching ordinary capture calls', () => {
    const findings = checkKotlin([
      'class ScreenTest {',
      '    @Test',
      '    fun `multi device helper`() {',
      '        composeTestRule.captureMultiDevice("home") {',
      '            HomeScreen()',
      '        }',
      '    }',
      '    @Test',
      '    fun `multi theme helper`() {',
      '        composeTestRule.captureMultiTheme("card") {',
      '            CardComponent()',
      '        }',
      '    }',
      '    @Test',
      '    fun `for device helper`() {',
      '        composeTestRule.captureForDevice(screenshotName = "home") { HomeScreen() }',
      '    }',
      '    @Test',
      '    fun `roborazzi calls`() {',
      '        root.captureRoboImage("out.png")',
      '    }',
      '    @Test',
      '    fun `roborazzi gif`() {',
      '        root.captureRoboGif("out.gif")',
      '    }',
      '    @Test',
      '    fun `roborazzi screen`() {',
      '        captureScreenRoboImage("out.png")',
      '    }',
      '    @Test',
      '    fun `paparazzi snapshot`() {',
      '        paparazzi.snapshot { HomeScreen() }',
      '    }',
      '    @Test',
      '    fun `paparazzi rule gif`() {',
      '        paparazziRule.gif { HomeScreen() }',
      '    }',
      '    @Test',
      '    fun `compare snapshot helper`() {',
      '        compareSnapshot(view, "home")',
      '    }',
      '    @Test',
      '    fun `take screenshot helper`() {',
      '        takeScreenshot("home")',
      '    }',
      '    @Test',
      '    fun `mockito captor`() {',
      '        captor.capture()',
      '    }',
      '    @Test',
      '    fun `mockito argument captor`() {',
      '        argumentCaptor.capture()',
      '    }',
      '    @Test',
      '    fun `mockk slot capture`() {',
      '        capture(slot)',
      '    }',
      '    @Test',
      '    fun `captured lowercase suffix`() {',
      '        capturedValue()',
      '    }',
      '    @Test',
      '    fun `non paparazzi snapshot`() {',
      '        repo.snapshot()',
      '    }',
      '    @Test',
      '    fun `non paparazzi gif`() {',
      '        encoder.gif()',
      '    }',
      '    @Test',
      '    fun `snapshot constructor`() {',
      '        MemoryAllocationSnapshot()',
      '    }',
      '    @Test',
      '    fun `snapshot getter`() {',
      '        repo.getSnapshot()',
      '    }',
      '}',
    ]);

    expect(findings.map((f) => [f.kind, f.testName])).toEqual([
      ['no_assertion', 'mockito captor'],
      ['no_assertion', 'mockito argument captor'],
      ['no_assertion', 'mockk slot capture'],
      ['no_assertion', 'captured lowercase suffix'],
      ['no_assertion', 'non paparazzi snapshot'],
      ['no_assertion', 'non paparazzi gif'],
      ['no_assertion', 'snapshot constructor'],
      ['no_assertion', 'snapshot getter'],
    ]);
  });

  it('recognizes common Android assertion forms and rejects near misses', () => {
    const findings = checkKotlin([
      'class AndroidFormsTest {',
      '    @Test',
      '    fun `compose rule assertion`() {',
      '        composeTestRule.onNodeWithText("x").assertIsDisplayed()',
      '    }',
      '    @Test',
      '    fun `espresso check`() {',
      '        onView(withId(1)).check(matches(isDisplayed()))',
      '    }',
      '    @Test',
      '    fun `truth chain`() {',
      '        assertThat(x).isEqualTo(y)',
      '    }',
      '    @Test',
      '    fun `mockk verify`() {',
      '        verify { repo.save() }',
      '    }',
      '    @Test',
      '    fun `mockk verify args`() {',
      '        verify(exactly = 1) { repo.save() }',
      '    }',
      '    @Test',
      '    fun `mockito verify`() {',
      '        verify(mock).call()',
      '    }',
      '    @Test',
      '    fun `mockito inOrder`() {',
      '        inOrder.verify(mock).call()',
      '    }',
      '    @Test',
      '    fun `mockito bdd should`() {',
      '        then(mock).should()',
      '    }',
      '    @Test',
      '    fun `mockito bdd no interactions`() {',
      '        then(mock).shouldHaveNoInteractions()',
      '    }',
      '    @Test',
      '    fun `kotest assertSoftly`() {',
      '        assertSoftly { x shouldBe y }',
      '    }',
      '    @Test',
      '    fun `strikt expectThat`() {',
      '        expectThat(x)',
      '    }',
      '    @Test',
      '    fun `nested lambdas`() = runBlocking {',
      '        repeat(2) {',
      '            items.forEach {',
      '                with(it) { apply { use { assertEquals(1, it) } } }',
      '            }',
      '        }',
      '    }',
      '    @Test',
      '    fun `unqualified should call`() {',
      '        should(x)',
      '    }',
      '    @Test',
      '    fun `shouldRetry call`() {',
      '        shouldRetry()',
      '    }',
      '    @Test',
      '    fun `turbine without await assertion`() = runTest {',
      '        flow.test { cancelAndIgnoreRemainingEvents() }',
      '    }',
      '    @Test',
      '    fun `nested lambdas without assertion`() = runBlocking {',
      '        repeat(2) { items.forEach { with(it) { apply { use { doWork() } } } } }',
      '    }',
      '}',
    ]);

    expect(findings.map((f) => [f.kind, f.testName])).toEqual([
      ['no_assertion', 'unqualified should call'],
      ['no_assertion', 'shouldRetry call'],
      ['no_assertion', 'turbine without await assertion'],
      ['no_assertion', 'nested lambdas without assertion'],
    ]);
  });

  it('follows same-file extensions, private classes, companion objects, and this calls, but ignores overrides and lifecycle methods', () => {
    const findings = checkKotlin([
      'class ScopeTest {',
      '    private val harness = Harness()',
      '    private val repo = FakeRepo()',
      '    @BeforeEach',
      '    fun setup() {',
      '        assertNotNull(harness)',
      '    }',
      '    @After',
      '    fun cleanup() {',
      '        verifyNoMoreInteractions(repo)',
      '    }',
      '    @AfterEach',
      '    fun tearDown() {',
      '        assertTrue(true)',
      '    }',
      '    @Test',
      '    fun `via extension`() {',
      '        compute().matchesExpected()',
      '    }',
      '    @Test',
      '    fun `via private class`() {',
      '        harness.validateState()',
      '    }',
      '    @Test',
      '    fun `via companion`() {',
      '        ScopeTest.validateGlobal()',
      '    }',
      '    @Test',
      '    fun `via this`() {',
      '        this.localHelper()',
      '    }',
      '    @Test',
      '    fun `only lifecycle asserts`() {',
      '        doWork()',
      '    }',
      '    @Test',
      '    fun `fake override does not count`() {',
      '        repo.save()',
      '    }',
      '    @Test',
      '    fun `unrelated receiver does not call member helper`() {',
      '        other.localHelper()',
      '    }',
      '    @Test',
      '    fun `extension without assertion`() {',
      '        compute().noOpExt()',
      '    }',
      '    @Test',
      '    fun `private class helper without assertion`() {',
      '        harness.noOp()',
      '    }',
      '    private fun Result.matchesExpected() {',
      '        assertEquals(1, value)',
      '    }',
      '    private fun Result.noOpExt() {',
      '        println(value)',
      '    }',
      '    private fun localHelper() {',
      '        assertTrue(ready)',
      '    }',
      '    private class Harness {',
      '        fun validateState() {',
      '            assertTrue(ready)',
      '        }',
      '        fun noOp() {',
      '            doWork()',
      '        }',
      '    }',
      '    private class FakeRepo : Repo {',
      '        override fun save() {',
      '            error("not implemented")',
      '        }',
      '    }',
      '    companion object {',
      '        fun validateGlobal() {',
      '            assertEquals(1, 1)',
      '        }',
      '    }',
      '}',
    ]);

    expect(findings.map((f) => [f.kind, f.testName])).toEqual([
      ['no_assertion', 'only lifecycle asserts'],
      ['no_assertion', 'fake override does not count'],
      ['no_assertion', 'unrelated receiver does not call member helper'],
      ['no_assertion', 'extension without assertion'],
      ['no_assertion', 'private class helper without assertion'],
    ]);
  });

  it('checks Java test classes including @Test(expected = ...) and helper methods', () => {
    const findings = checkJava([
      'package p;',
      'import org.junit.Test;',
      'public class SampleTest {',
      '    @Test',
      '    public void missingAssertion() {',
      '        compute();',
      '    }',
      '    @Test(expected = IllegalArgumentException.class)',
      '    public void expectedException() {',
      '        parse("bad");',
      '    }',
      '    @Test',
      '    public void usesHelper() {',
      '        verifyState();',
      '    }',
      '    private void verifyState() {',
      '        org.junit.Assert.assertTrue(ready());',
      '    }',
      '}',
    ]);

    expect(findings.map((f) => [f.kind, f.line, f.testName])).toEqual([
      ['no_assertion', 5, 'missingAssertion'],
    ]);
  });

  it('follows Java static and private inner class helpers while skipping @Override methods', () => {
    const findings = checkJava([
      'import org.junit.Test;',
      'public class JavaScopeTest {',
      '    private final Helper helper = new Helper();',
      '    private final FakeRepo repo = new FakeRepo();',
      '    @Test',
      '    public void viaStatic() {',
      '        JavaScopeTest.validateStatic();',
      '    }',
      '    @Test',
      '    public void viaPrivateClass() {',
      '        helper.validate();',
      '    }',
      '    @Test',
      '    public void overrideDoesNotCount() {',
      '        repo.save();',
      '    }',
      '    static void validateStatic() {',
      '        org.junit.Assert.assertTrue(true);',
      '    }',
      '    private static class Helper {',
      '        void validate() {',
      '            org.junit.Assert.assertEquals(1, 1);',
      '        }',
      '    }',
      '    private static class FakeRepo {',
      '        @Override',
      '        public void save() {',
      '            throw new IllegalStateException();',
      '        }',
      '    }',
      '}',
    ]);

    expect(findings.map((f) => [f.kind, f.testName])).toEqual([
      ['no_assertion', 'overrideDoesNotCount'],
    ]);
  });

  it('does not throw on uncompilable or truncated source', () => {
    expect(() => checkKotlin(['@Test fun broken( {', 'val x = "unterminated'])).not.toThrow();
  });
});

describe('checkTestSource: reflection', () => {
  it('flags reflection and Unsafe usage and ignores comments and strings', () => {
    const findings = checkKotlin([
      'import sun.misc.Unsafe',
      '// field.setAccessible(true)',
      'class SampleTest {',
      '    val note = "getDeclaredField"',
      '    @Test',
      '    fun `uses reflection`() {',
      '        val f = Foo::class.java.getDeclaredField("secret")',
      '        f.isAccessible = true',
      '        assertEquals(1, 2)',
      '    }',
      '}',
    ]);

    expect(findings.map((f) => [f.kind, f.line, f.testName])).toEqual([
      ['reflection', 1, null],
      ['reflection', 7, 'uses reflection'],
      ['reflection', 8, 'uses reflection'],
    ]);
  });

  it('flags jdk.internal.misc.Unsafe and declaredMemberProperties', () => {
    const findings = checkKotlin([
      'import jdk.internal.misc.Unsafe',
      'val props = Foo::class.declaredMemberProperties',
    ]);

    expect(findings.map((f) => [f.kind, f.line])).toEqual([
      ['reflection', 1],
      ['reflection', 2],
    ]);
  });
});

describe('checkTestSource: swallowed_exception', () => {
  it('flags empty catches and print-only catches', () => {
    const findings = checkKotlin([
      'class SampleTest {',
      '    @Test',
      '    fun `empty catch`() {',
      '        try { run() } catch (e: Exception) {}',
      '        assertEquals(1, result)',
      '    }',
      '    @Test',
      '    fun `print catch`() {',
      '        try {',
      '            run()',
      '        } catch (e: Exception) {',
      '            e.printStackTrace()',
      '        }',
      '        assertEquals(1, result)',
      '    }',
      '}',
    ]);

    expect(findings.map((f) => [f.kind, f.line, f.testName])).toEqual([
      ['swallowed_exception', 4, 'empty catch'],
      ['swallowed_exception', 11, 'print catch'],
    ]);
  });

  it('does not flag catches that rethrow, fail, assert, or record for a later assertion', () => {
    const findings = checkKotlin([
      'class SampleTest {',
      '    @Test',
      '    fun `rethrows`() {',
      '        try { run() } catch (e: Exception) { throw e }',
      '        assertEquals(1, result)',
      '    }',
      '    @Test',
      '    fun `calls fail`() {',
      '        try { run() } catch (e: Exception) { fail("unexpected") }',
      '    }',
      '    @Test',
      '    fun `asserts in catch`() {',
      '        try { run() } catch (e: IllegalArgumentException) { assertEquals("bad", e.message) }',
      '    }',
      '    @Test',
      '    fun `records for assertion`() {',
      '        var caught: Exception? = null',
      '        try { run() } catch (e: Exception) { caught = e }',
      '        assertNotNull(caught)',
      '    }',
      '}',
    ]);

    expect(findings).toEqual([]);
  });

  it('handles Java try-with-resources', () => {
    const findings = checkJava([
      'import org.junit.Test;',
      'public class SampleTest {',
      '    @Test',
      '    public void swallowed() {',
      '        try (var stream = open()) {',
      '            stream.read();',
      '        } catch (Exception e) {',
      '            System.err.println(e.getMessage());',
      '        }',
      '        assertEquals(1, value);',
      '    }',
      '}',
    ]);

    expect(findings.map((f) => [f.kind, f.line])).toEqual([['swallowed_exception', 7]]);
  });
});

describe('checkTestSource: constant_assertion', () => {
  it('flags obvious constant assertions', () => {
    const findings = checkKotlin([
      'class SampleTest {',
      '    @Test',
      '    fun `constants`() {',
      '        assertTrue(true)',
      '        assertFalse(false)',
      '        assert(true)',
      '        assertEquals(x, x)',
      '        assertEquals(1, 1)',
      '        assertEquals("ok", "ok")',
      '        assertEquals(user.id, user.id)',
      '        assertEquals<Int>(1, 1)',
      '        assertEquals<Map<String, List<Int>>>(map, map)',
      '    }',
      '}',
    ]);

    expect(findings.map((f) => [f.kind, f.line])).toEqual([
      ['constant_assertion', 4],
      ['constant_assertion', 5],
      ['constant_assertion', 6],
      ['constant_assertion', 7],
      ['constant_assertion', 8],
      ['constant_assertion', 9],
      ['constant_assertion', 10],
      ['constant_assertion', 11],
      ['constant_assertion', 12],
    ]);
  });

  it('ignores non-trivial or distinct arguments and 3-arg assertEquals', () => {
    const findings = checkKotlin([
      'class SampleTest {',
      '    @Test',
      '    fun `non constants`() {',
      '        assertEquals(x, y)',
      '        assertEquals<Int>(x, y)',
      '        assertEquals(counter.next(), counter.next())',
      '        assertEquals(a + b, a + b)',
      '        assertEquals("${next()}", "${next()}")',
      '        assertEquals(a, a, 0.01)',
      '        assertTrue(isReady())',
      '    }',
      '}',
    ]);

    expect(findings).toEqual([]);
  });
});

describe('matchesClassFilter', () => {
  it('matches exact FQNs, simple names, wildcards, and method filters', () => {
    expect(matchesClassFilter('com.example.FooTest', 'com.example.FooTest')).toBe(true);
    expect(matchesClassFilter('com.example.FooTest', 'FooTest')).toBe(true);
    expect(matchesClassFilter('com.example.FooTest', 'com.example.*')).toBe(true);
    expect(matchesClassFilter('com.example.FooTest', 'com.example.FooTest.runs fast')).toBe(true);
    expect(matchesClassFilter('com.example.FooTest', 'com.other.BarTest')).toBe(false);
    expect(matchesClassFilter('com.example.FooTest', 'BarTest')).toBe(false);
  });
});

describe('checkTests', () => {
  let projectDir: string;
  let outsideDir: string;

  beforeEach(async () => {
    projectDir = await createTempDir('check-tests-');
    outsideDir = await createTempDir('check-outside-');
    await writeFiles(projectDir, {
      'settings.gradle.kts': 'include(":app")',
      'app/build.gradle.kts': 'plugins { id("com.android.application") }',
      'app/src/test/kotlin/p/AlphaTest.kt': [
        'package p',
        'class AlphaTest {',
        '    @Test fun bad() { run() }',
        '}',
      ].join('\n'),
      'app/src/testDebug/kotlin/p/BetaTest.kt': [
        'package p',
        'class BetaTest {',
        '    @Test fun ok() { assertTrue(ready()) }',
        '}',
      ].join('\n'),
      'app/src/androidTest/kotlin/p/DeviceTest.kt': [
        'package p',
        'class DeviceTest {',
        '    @Test fun ignored() { run() }',
        '}',
      ].join('\n'),
    });
  });

  afterEach(async () => {
    await removeTempDir(projectDir);
    await removeTempDir(outsideDir);
  });

  it('checks all local unit-test source sets and ignores androidTest', async () => {
    const result = await checkTests(projectDir, { module: ':app' });

    expect(result).toMatchObject({
      module: ':app',
      filesChecked: 2,
      findings: [
        {
          kind: 'no_assertion',
          file: 'app/src/test/kotlin/p/AlphaTest.kt',
          line: 3,
          testName: 'bad',
        },
      ],
    });
  });

  it('filters to the requested class', async () => {
    const result = await checkTests(projectDir, { module: ':app', tests: 'p.BetaTest' });

    expect(result).toEqual({
      module: ':app',
      filesChecked: 1,
    });
  });

  it('caps findings and counts omitted ones', async () => {
    const tests = Array.from(
      { length: MAX_CHECK_FINDINGS + 5 },
      (_, i) => `    @Test fun t${i}() { run() }`,
    ).join('\n');
    await writeFiles(projectDir, {
      'app/src/test/kotlin/p/ManyTest.kt': `package p\nclass ManyTest {\n${tests}\n}\n`,
    });

    const result = await checkTests(projectDir, { module: ':app', tests: 'p.ManyTest' });

    expect(result.findings).toHaveLength(MAX_CHECK_FINDINGS);
    expect(result.omittedFindings).toBe(5);
  });

  it('does not read files symlinked from outside the project directory', async () => {
    await writeFiles(outsideDir, {
      'SecretTest.kt': 'package p\nimport sun.misc.Unsafe\nclass SecretTest { @Test fun a() {} }\n',
    });
    const linkPath = path.join(projectDir, 'app', 'src', 'test', 'kotlin', 'p', 'SecretTest.kt');
    await symlink(path.join(outsideDir, 'SecretTest.kt'), linkPath).catch(() => undefined);

    const result = await checkTests(projectDir, { module: ':app' });

    expect((result.findings ?? []).every((f) => !f.file.includes('SecretTest'))).toBe(true);
  });

  it('rejects invalid module paths and filters', async () => {
    await expect(checkTests(projectDir, { module: '../outside' })).rejects.toThrow(UserError);
    await expect(checkTests(projectDir, { module: ':app', tests: '--evil' })).rejects.toThrow(
      UserError,
    );
  });
});
