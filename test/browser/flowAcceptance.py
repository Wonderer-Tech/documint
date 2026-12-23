"""Exercise real D2 output under the report's offline CSP."""
from pathlib import Path
import os
from playwright.sync_api import sync_playwright, expect

with sync_playwright() as playwright:
    if os.environ.get("DOCUMINT_FLOW_BROWSER") == "firefox":
        browser = playwright.firefox.launch()
    else:
        browser = playwright.chromium.launch(
            executable_path=os.environ.get("CHROMIUM_EXECUTABLE"), args=["--no-sandbox"])
    page = browser.new_page(offline=True)
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("console", lambda msg: errors.append(msg.text) if msg.type == "error" else None)
    page.goto(Path("test-results/flows.html").resolve().as_uri())
    panel = page.locator("#dm-flows")
    def control(name):
        return panel.locator(f'[data-df="{name}"]')

    panel.locator("input").fill("Execution submitForm")
    expect(control("detail")).to_have_text("submitForm")
    control("speed").select_option("2")
    control("play").click()
    expect(panel.locator(".travel")).to_have_count(1)
    control("play").click()
    expect(control("play")).to_have_text("Play")
    control("play").click()
    expect(control("detail")).to_have_text("!form.valid")
    expect(control("next")).to_be_disabled()
    control("choices").get_by_text("Yes").click()
    expect(control("detail")).to_have_text("Return showError()")
    control("prev").click()
    control("choices").get_by_text("No").click()
    expect(control("detail")).to_have_text("await save()")
    control("next").click()
    expect(control("detail")).to_have_text("Return confirm()")
    expect(control("source")).to_have_attribute("href", "../src/form.ts#L5")
    expect(control("docs")).to_be_visible()
    control("reset").click()
    before = control("scene").get_attribute("transform")
    control("in").click()
    assert control("scene").get_attribute("transform") != before
    control("fit").click()
    panel.get_by_role("button", name="Return confirm()").press("Enter")
    expect(control("detail")).to_have_text("Return confirm()")
    panel.locator("input").fill("missing function")
    expect(control("canvas")).not_to_be_visible()
    panel.locator("input").fill("retry")
    expect(control("detail")).to_have_text("retry")
    control("next").click()
    control("choices").get_by_text("Yes").click()
    control("next").click()
    control("choices").get_by_text("No").click()
    expect(control("detail")).to_have_text("Return done()")
    panel.locator("input").fill("")
    options = control("picker").locator('optgroup[label="Execution"] option').evaluate_all(
        "items => items.filter(o => o.text.includes('submit ·')).map(o => o.value)")
    assert len(options) == 16, options
    for index in options:
        control("picker").select_option(index)
        control("next").click()
        control("choices").get_by_text("Yes").click()
        expect(control("next")).to_be_disabled()
        control("prev").click()
        control("choices").get_by_text("No").click()
        expect(control("source")).to_be_visible()
    panel.locator("input").fill("structure src/form.json")
    expect(control("mode")).to_contain_text("containment")
    control("next").click()
    expect(control("detail")).to_have_text("jobs")
    panel.locator("input").fill("Calls run · src/caller.ts")
    expect(control("mode")).to_contain_text("Static calls")
    expect(control("detail")).to_have_text("run")
    expect(control("play")).to_be_disabled()
    control("choices").get_by_role("button", name="Calls: work").click()
    expect(control("detail")).to_have_text("work")
    expect(control("source")).to_have_attribute("href", "../src/callee.ts#L1")
    control("open").click()
    expect(control("choices").get_by_role("button", name="Called by: run")).to_be_visible()
    expect(control("choices").get_by_role("link")).to_have_attribute("href", "../src/caller.ts#L2")
    control("choices").get_by_role("button", name="Called by: run").click()
    expect(control("detail")).to_have_text("run")
    page.set_viewport_size({"width": 390, "height": 844})
    assert panel.evaluate("el => el.scrollWidth <= el.clientWidth")
    assert not errors, errors
    print("PASS: D2 offline playback, branch paths, loop, links, zoom, keyboard, mobile, cross-file caller/callee navigation")
    browser.close()
