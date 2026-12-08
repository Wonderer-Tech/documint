"""Offline behavior, accessibility and export acceptance for the actual renderer.

Run test:browser:fixtures first. Uses the same Python/Chromium overrides as the
existing reader suite, without a live AI provider or remote asset access.
"""
from pathlib import Path
import json
import os
import re
import struct
import xml.etree.ElementTree as ET
from playwright.sync_api import sync_playwright, expect

root = Path("test-results/mind-map-browser")
metadata = json.loads((root / "fixtures.json").read_text())
results = []

with sync_playwright() as playwright:
    launch = {"headless": True, "args": ["--no-sandbox"]}
    if os.environ.get("CHROMIUM_EXECUTABLE"):
        launch["executable_path"] = os.environ["CHROMIUM_EXECUTABLE"]
    browser = playwright.chromium.launch(**launch)

    for name in ["local", "ai", "fallback", "hostile", "large", "empty"]:
        context = browser.new_context(viewport={"width": 1440, "height": 1000}, accept_downloads=True)
        context.route(re.compile(r"^https?://"), lambda route: route.abort())
        page = context.new_page()
        page.set_default_timeout(7000)
        errors, external_requests = [], []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.on("request", lambda request: external_requests.append(request.url) if request.url.startswith(("http://", "https://")) else None)
        try:
            page.goto((root / f"{name}.html").resolve().as_uri(), wait_until="load")
            if name == "empty":
                assert page.locator("#documint-mind-map").count() == 0
                assert not errors
                results.append({"fixture": name, "result": "PASS", "checks": ["no empty interactive surface", "no browser errors"]})
                print("PASS: empty mind map is omitted")
                continue

            host = page.locator('#documint-mind-map[data-mm-ready="true"]')
            expect(host).to_have_count(1)
            host.scroll_into_view_if_needed()
            nodes = host.locator('[data-mm-node][role="treeitem"]')
            initial = nodes.count()
            assert initial > 1
            expect(host.locator('[data-mm-node][tabindex="0"]')).to_have_count(1)
            assert not external_requests, external_requests

            if name == "hostile":
                assert not page.evaluate("Boolean(window.mindMapInjected)")
                assert host.locator("img,script[src],svg[onload]").count() == 0
                assert "<img" in host.locator("#dm-mm-details h3").inner_text()
                host.locator("#dm-mm-search").fill("<svg onload=")
                page.wait_for_timeout(150)
                assert not page.evaluate("Boolean(window.mindMapInjected)")
                assert not errors
                results.append({"fixture": name, "result": "PASS", "checks": ["hostile data remains text", "no requests", "no browser errors"]})
                print("PASS: hostile mind-map strings remain inert")
                continue

            # Tree layout is the sole default. Every non-root card sits in a horizontal depth column.
            assert host.locator('[data-mm-layout]').count() == 0
            assert host.locator('.dm-mm-ring').count() == 0
            assert nodes.count() == initial
            expect(host.locator('.dm-mm-root')).to_have_attribute("transform", "translate(0 0)")
            assert nodes.evaluate_all("nodes => nodes.every(n => Number.isInteger(n.transform.baseVal.getItem(0).matrix.e / 284))")
            host.locator('[data-mm-action="dependencies"]').click()
            expect(host.locator('#dm-mm-legend')).to_be_visible()
            host.locator('[data-mm-action="dependencies"]').click()
            expect(host.locator('#dm-mm-legend')).to_be_hidden()
            expect(host.locator('#dm-mm-overview')).to_be_visible()
            assert host.locator('#dm-mm-overview-nodes circle').count() == nodes.count()
            host.locator('#dm-mm-depth').select_option('5')
            expect(host.locator('#dm-mm-depth')).to_have_value('5')
            host.locator('#dm-mm-depth').select_option('1')
            expect(host.locator('#dm-mm-depth')).to_have_value('1')
            if name == "fallback":
                assert "unavailable" in host.locator(".dm-mm-notice").inner_text()
                assert host.locator('[data-mm-view="ai"]').count() == 0

            host.locator('[data-mm-action="collapse"]').click()
            overview = nodes.count()
            host.locator('[data-mm-action="expand"]').click()
            # Expanded trees may reflow rows, but depth columns and card clearance remain valid.
            assert nodes.evaluate_all("""nodes => {
                const points = nodes.map(n => n.transform.baseVal.getItem(0).matrix);
                return points.every((a,i) => Number.isInteger(a.e / 284) &&
                    points.slice(i+1).every(b => Math.abs(a.e-b.e) >= 216 || Math.abs(a.f-b.f) >= 70));
            }""")
            assert nodes.count() > overview
            tree = page.locator("#dm-mindmap-data").evaluate("e => { const d=JSON.parse(e.textContent); return d.ai || d.local; }")
            assert nodes.count() == tree["nodeCount"]
            host.locator('[data-mm-action="fit"]').click()
            canvas_bounds = host.locator(".dm-mm-canvas").bounding_box()
            graph_bounds = host.locator(".dm-mm-world").bounding_box()
            assert graph_bounds["x"] >= canvas_bounds["x"] - 1
            assert graph_bounds["y"] >= canvas_bounds["y"] - 1
            assert graph_bounds["x"] + graph_bounds["width"] <= canvas_bounds["x"] + canvas_bounds["width"] + 1
            assert graph_bounds["y"] + graph_bounds["height"] <= canvas_bounds["y"] + canvas_bounds["height"] + 1, (name, "Fit must include every visible branch", graph_bounds, canvas_bounds)

            # Keyboard expansion/collapse reveals children and keeps a single roving tab stop.
            host.locator('[data-mm-action="collapse"]').click()
            first_branch = nodes.nth(1)
            first_branch.focus()
            page.keyboard.press("ArrowRight")
            expect(first_branch).to_have_attribute("aria-expanded", "true")
            page.keyboard.press("ArrowRight")
            assert page.evaluate('document.activeElement.getAttribute("data-mm-node")') != first_branch.get_attribute("data-mm-node")
            page.keyboard.press("ArrowLeft")
            page.keyboard.press("ArrowLeft")
            expect(first_branch).to_have_attribute("aria-expanded", "false")
            expect(host.locator('[data-mm-node][tabindex="0"]')).to_have_count(1)

            if name == "large":
                data = page.locator("#dm-mindmap-data").evaluate("e => JSON.parse(e.textContent)")
                represented = set()
                def gather(node):
                    represented.update(source["path"] for source in node["sources"])
                    for child in node["children"]:
                        gather(child)
                gather(data["local"]["root"])
                omitted = next(file["path"] for file in data["files"] if file["path"] not in represented)
                assert data["local"]["nodeCount"] <= 600
                assert data["local"]["omittedFileCount"] > 0
                host.locator("#dm-mm-search").fill(omitted)
                expect(host.locator("#dm-mm-file-card .dm-mm-file-path")).to_have_text(omitted)
                expect(host.locator("#dm-mm-details")).to_contain_text("outside the current map view")
                host.locator('#dm-mm-file-card button', has_text='Focus file in map').click()
                expect(host.locator('#dm-mm-file-card .dm-mm-file-path')).to_have_text(omitted)
                expect(host.locator('.dm-mm-root')).to_have_attribute("transform", "translate(0 0)")
                host.locator('[data-mm-action="back"]').click()
                expect(host.locator('[data-mm-action="back"]')).to_be_disabled()
                assert not errors
                assert not external_requests
                results.append({"fixture": name, "result": "PASS", "checks": ["bounded 700-file map", "omitted-file search", "keyboard", "branch controls", "no requests/errors"]})
                print("PASS: large map bounds and off-canvas source search")
                continue

            # Searching a hidden leaf reveals its ancestors and checks actual symbol line evidence.
            search = host.locator("#dm-mm-search")
            search.fill("readKey")
            expect(host.locator("#dm-mm-file-card .dm-mm-file-path")).to_have_text("src/security/credentials.ts")
            expect(host.locator("#dm-mm-file-card")).to_contain_text("readKey:2")
            expect(host.locator('#dm-mm-file-card a[href="../src/security/credentials.ts#L2"]')).to_have_count(1 if name != "ai" else 2)
            expect(host.locator("#dm-mm-coverage")).to_contain_text(f'{metadata["files"]} of {metadata["files"]}')
            assert host.locator('[data-mm-node][aria-selected="true"]').count() == 1
            if name != "ai":
                selected_id = host.locator('[data-mm-node][aria-selected="true"]').get_attribute("data-mm-node")
                host.locator('[data-mm-action="focus"]').click()
                expect(host.locator('#dm-mm-breadcrumb')).to_contain_text("credentials.ts")
                expect(host.locator('.dm-mm-root')).to_have_attribute("transform", "translate(0 0)")
                expect(host.locator('[data-mm-action="back"]')).to_be_enabled()
                focused_count = nodes.count()
                host.locator('[data-mm-action="zoom-in"]').click()
                host.locator('[data-mm-action="zoom-in"]').click()
                assert nodes.count() == focused_count, "Tree zoom must not change branch expansion"
                host.locator('#dm-mm-depth').select_option('2')
                expect(host.locator('[data-mm-node]', has_text="readKey")).to_have_count(1)
                host.locator('[data-mm-action="dependencies"]').click()
                expect(host.locator('[data-mm-relation="selected"]')).not_to_have_count(0)
                host.locator('[data-mm-action="dependencies"]').click()
                host.locator('[data-mm-action="back"]').click()
                expect(host.locator('[data-mm-node][aria-selected="true"]')).to_have_attribute("data-mm-node", selected_id)
            host.locator('[data-mm-action="next"]').click()
            expect(host.locator("#dm-mm-search-count")).to_contain_text("2/")
            host.locator('[data-mm-action="previous"]').click()
            expect(host.locator("#dm-mm-file-card .dm-mm-file-path")).to_have_text("src/security/credentials.ts")
            # Relation navigation stays within the inspector.
            host.locator("#dm-mm-file-card .dm-mm-source-list button", has_text="src/providers/factory.ts").click()
            expect(host.locator("#dm-mm-file-card .dm-mm-file-path")).to_have_text("src/providers/factory.ts")
            host.locator("#dm-mm-file-card button", has_text="Read file documentation").click()
            assert page.evaluate('document.activeElement.getAttribute("data-documint-file-path")') == "src/providers/factory.ts"
            host.scroll_into_view_if_needed()

            search.fill("no-such-mind-map-symbol-87349")
            expect(host.locator("#dm-mm-search-count")).to_have_text("0")
            expect(host.locator('[data-mm-action="next"]')).to_be_disabled()
            search.press("Escape")
            expect(search).to_have_value("")
            assert not page.locator("#searchInput").evaluate("e => e === document.activeElement")

            if name == "ai":
                expect(host.locator("#dm-mm-provenance")).to_contain_text("interpretations")
                host.locator('[data-mm-view="local"]').click()
                expect(host.locator('[data-mm-view="local"]')).to_have_attribute("aria-pressed", "true")
                expect(host.locator("#dm-mm-details .dm-mm-badge").first).to_have_text("Source evidence")
                host.locator('[data-mm-view="ai"]').click()
                expect(host.locator("#dm-mm-details .dm-mm-badge").first).to_have_text("AI interpretation")

            # Zoom and drag change the transform; Fit restores a usable overview.
            host.locator('[data-mm-action="collapse"]').click()
            before = host.locator("#dm-mm-zoom-value").inner_text()
            host.locator('[data-mm-action="zoom-in"]').click()
            assert host.locator("#dm-mm-zoom-value").inner_text() != before
            host.locator('[data-mm-action="zoom-out"]').click()
            canvas = host.locator(".dm-mm-canvas")
            # Raw mouse coordinates do not auto-scroll, unlike locator.click().
            # Bring the actual canvas into view and verify its hit target first.
            canvas.scroll_into_view_if_needed()
            page.evaluate("() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))")
            start = canvas.evaluate("""svg => {
                const r = svg.getBoundingClientRect();
                for (const dy of [40, 80, 120]) {
                    const x = r.left + 35, y = r.top + dy;
                    const hit = document.elementFromPoint(x, y);
                    if (hit && svg.contains(hit) && x + 60 < Math.min(r.right, innerWidth) &&
                        y + 35 < Math.min(r.bottom, innerHeight)) return {x, y};
                }
                return null;
            }""")
            assert start, (name, "No visible unobstructed canvas drag target")
            world = host.locator(".dm-mm-world")
            transform = world.get_attribute("transform")
            page.mouse.move(start["x"], start["y"])
            page.mouse.down()
            try:
                page.mouse.move(start["x"] + 60, start["y"] + 35, steps=6)
                expect(canvas).to_have_class(re.compile(r"dm-mm-dragging"))
                assert world.get_attribute("transform") != transform, (name, "Drag did not pan")
            finally:
                page.mouse.up()
            expect(canvas).not_to_have_class(re.compile(r"dm-mm-dragging"))
            assert world.get_attribute("transform") != transform, (name, "Pan was reset after release")
            host.locator('[data-mm-action="fit"]').click()

            # Fullscreen is modal, traps focus, exits with Escape, and restores the control.
            fullscreen = host.locator('[data-mm-action="fullscreen"]')
            fullscreen.click()
            expect(host).to_have_attribute("aria-modal", "true")
            assert page.locator("#mainContent").evaluate("e => e.inert")
            expect(fullscreen).to_have_attribute("aria-pressed", "true")
            host.locator('[data-mm-view]').first.focus()
            page.keyboard.press("Shift+Tab")
            assert host.evaluate("e => e.contains(document.activeElement)")
            page.keyboard.press("Escape")
            expect(fullscreen).to_have_attribute("aria-pressed", "false")
            assert fullscreen.evaluate("e => e === document.activeElement")
            assert not page.locator("#mainContent").evaluate("e => e.inert")

            for extension in ["svg", "png"]:
                with page.expect_download() as event:
                    host.locator(f'[data-mm-action="{extension}"]').click()
                download = event.value
                destination = root / f"{name}-export.{extension}"
                download.save_as(destination)
                contents = destination.read_bytes()
                assert len(contents) > 100
                if extension == "svg":
                    image = ET.fromstring(contents)
                    assert image.tag.endswith("svg")
                    assert not any(node.tag.endswith("script") or any(key.lower().startswith("on") for key in node.attrib) for node in image.iter())
                    assert "source" in contents.decode().lower()
                else:
                    assert contents.startswith(b"\x89PNG\r\n\x1a\n")
                    width, height = struct.unpack(">II", contents[16:24])
                    assert 0 < width <= 8192 and 0 < height <= 8192 and width * height <= 16_000_000
                expect(host.locator(f'[data-mm-action="{extension}"]')).to_be_enabled()

            host.screenshot(path=str(root / f"{name}-dark.png"))
            page.locator("#themeBtn").click()
            expect(page.locator("html")).to_have_attribute("data-theme", "light")
            host.screenshot(path=str(root / f"{name}-light.png"))
            for width in [320, 390, 768, 1024]:
                page.set_viewport_size({"width": width, "height": 844})
                host.scroll_into_view_if_needed()
                assert page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1"), (name, width)
                expect(search).to_be_visible()
                assert host.locator(".dm-mm-canvas").bounding_box()["width"] > 100
            page.set_viewport_size({"width": 390, "height": 844})
            host.screenshot(path=str(root / f"{name}-mobile.png"))
            page.emulate_media(reduced_motion="reduce")
            host.locator('[data-mm-action="expand"]').click()
            assert not errors, errors
            assert not external_requests, external_requests
            results.append({"fixture": name, "result": "PASS", "checks": ["branch controls", "keyboard", "search and ancestor reveal", "source/symbol/dependency evidence", "report navigation", "zoom/pan/fit", "fullscreen and focus", "SVG/PNG exports", "theme", "mobile", "reduced motion", "no requests/errors"]})
            print(f"PASS: {name} mind-map interaction, evidence, exports, theme, mobile, fullscreen")
        except Exception as error:
            page.screenshot(path=str(root / f"{name}-failure.png"))
            results.append({"fixture": name, "result": "FAIL", "error": str(error), "browser_errors": errors})
            (root / "results.json").write_text(json.dumps(results, indent=2))
            raise
        finally:
            context.close()

    # Exercise the real sidebar script without an extension-host/API connection.
    context = browser.new_context(viewport={"width": 390, "height": 1000})
    context.add_init_script("window.sidebarMessages=[];window.acquireVsCodeApi=()=>({postMessage:m=>window.sidebarMessages.push(m)});")
    page = context.new_page()
    page.goto((root / "sidebar.html").resolve().as_uri())
    expect(page.locator("#mindMapMode")).to_have_count(0)
    expect(page.locator("#generationMode")).to_be_visible()
    generate_button = page.locator("#generateBtn")
    expect(generate_button).to_be_enabled()
    generate_button.click()
    expect(generate_button).to_be_disabled()
    assert page.evaluate("sidebarMessages.findLast(m=>m.type==='generate-documentation').payload.mindMapMode") == "auto"
    page.evaluate("window.dispatchEvent(new MessageEvent('message',{data:{type:'complete'}}))")
    expect(generate_button).to_be_enabled()
    page.evaluate("window.dispatchEvent(new MessageEvent('message',{data:{type:'settings-normalized',settings:{mindMapMode:'off'}}}))")
    expect(page.locator("#mindMapMode")).to_have_count(0)
    generate_button.click()
    expect(generate_button).to_be_disabled()
    assert page.evaluate("sidebarMessages.findLast(m=>m.type==='generate-documentation').payload.mindMapMode") == "auto"
    results.append({"fixture": "sidebar", "result": "PASS", "checks": ["no mind-map dropdown", "automatic map payload", "generation mode retained", "legacy setting does not disable sidebar map"]})
    print("PASS: automatic sidebar mind map without separate dropdown")
    context.close()
    browser.close()

(root / "results.json").write_text(json.dumps(results, indent=2))
