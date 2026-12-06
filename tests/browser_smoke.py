import os

from playwright.sync_api import expect, sync_playwright

base = os.getenv("SAMEPAGE_URL", "http://127.0.0.1:8769")
with sync_playwright() as p:
    options = (
        {"executable_path": os.environ["CHROMIUM"]} if "CHROMIUM" in os.environ else {}
    )
    browser = p.chromium.launch(**options)
    alice, bob = (browser.new_context().new_page() for _ in range(2))
    alice.goto(base)
    alice.get_by_label("Your display name").fill("Alice")
    alice.get_by_role("button", name="Create room").click()
    invite = alice.get_by_role("link", name="Room invite link")
    expect(invite).to_be_visible()
    bob.goto(invite.get_attribute("href"))
    bob.get_by_label("Your display name").fill("Bob")
    bob.get_by_role("button", name="Join room").click()
    for page in (alice, bob):
        expect(page.locator("#people")).to_have_text("Alice · Bob (2/2)")
        expect(page.locator("#connection")).to_have_text("Board synced")

    def publish(page, venue, covered=False):
        page.locator("#venue").fill(venue)
        page.locator("#budget").fill("2500000")
        if covered:
            page.get_by_label("Covered venue required").check()
        page.get_by_role("button", name="Publish proposal").click()

    def approve(page):
        page.get_by_role("button", name="Approve this version").click()

    publish(alice, "Garden Terrace")
    expect(bob.locator("#card")).to_contain_text("Garden Terrace")
    approve(alice)
    expect(bob.locator("#card")).to_contain_text("1/2 approvals")

    bob.get_by_role("button", name="Review new version").wait_for()
    bob.locator("#venue").fill("Orchard Hall")
    bob.locator("#budget").fill("2500000")
    bob.get_by_role("button", name="Review new version").click()
    publish(bob, "Orchard Hall", True)
    expect(alice.locator("#card")).to_contain_text("Orchard Hall")
    expect(alice.locator("#card")).to_contain_text("0/2 approvals")
    approve(alice)
    approve(bob)
    for page in (alice, bob):
        expect(page.locator("#card")).to_contain_text("Confirmed by both participants")
    browser.close()
print(
    "PASS: two browser sessions, synced proposal, invalidation, and explicit confirmation"
)
