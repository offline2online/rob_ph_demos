#!/usr/bin/env python3
"""Generate 7eleven-import.json — 7-Eleven US menu import (USD), same shape as gen_kfc.py.

Photos: images/7-eleven/*.webp, 7-Eleven's own product photography (sources.json lists each URL).
Boards: 7eleven-boards.json — the KFC brand's six Offer Board templates in 7-Eleven's colours.
Backgrounds and price lettering are cut away where a photo came from an offer banner; the food itself is never redrawn.
Prices are for demos. 7-Eleven prices by store and publishes no national list: SOURCED holds
the SKUs whose price came from a 7-Eleven release or press review; the rest are typical US prices.
Featured items also have a <photo>-hero.webp with clear space for the hero panel's text (imagesLarge).
Calories are left blank rather than invented.
"""
import base64, datetime, json, pathlib

ROOT = pathlib.Path(__file__).resolve().parent
NOW = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
BRAND_ID = "mxshm2hyedsie1"   # the 7-ELEVEN brand already in menuboard/brands

FOOD, DRINK, DEAL, BRK = ["lunch", "dinner"], ["drinks"], ["specials"], ["breakfast"]
SOURCED = {"7E-GRL-001", "7E-GRL-002", "7E-GRL-003", "7E-SAN-001", "7E-SAN-006", "7E-DEA-001",
           "7E-DEA-003", "7E-DEA-004", "7E-BDL-001"}

# category -> SKU prefix, menu types, [(name, price, photo, short description, extras)]
MENU = [
 ("Pizza", "PIZ", FOOD, [
  ("Large Pepperoni Pizza", 8.99, "pizza-pepperoni", "Whole pizza loaded with thick-sliced pepperoni and melted mozzarella.",
   dict(featured=2, offerPrice=6.99, note="BIG DEAL", headline="Baked fresh 24/7", ingredients=["Pizza Crust", "Tomato Sauce", "Mozzarella", "Pepperoni"])),
  ("Large Cheese Pizza", 8.49, "pizza-cheese", "Whole pizza topped with 100% real mozzarella.", dict(ingredients=["Pizza Crust", "Tomato Sauce", "Mozzarella"])),
  ("Large Extreme Meat Pizza", 9.99, "pizza-extreme-meat", "Sausage, ham, bacon, beef and Canadian bacon on one pizza.",
   dict(ingredients=["Pizza Crust", "Tomato Sauce", "Mozzarella", "Sausage", "Ham", "Bacon", "Beef", "Canadian Bacon"])),
 ]),
 ("Wings & Chicken", "WNG", FOOD, [
  ("Buffalo Bone-In Wings, 5 pc", 6.49, "wings-buffalo", "Five bone-in wings tossed in tangy Buffalo sauce.",
   dict(featured=3, offerPrice=5.00, note="BIG DEAL", headline="Get saucy", ingredients=["Chicken Wings", "Buffalo Sauce"])),
  ("Spicy Breaded Bone-In Wings, 5 pc", 6.49, "wings-spicy-breaded", "Five crunchy bone-in wings in a spicy breading.", dict(ingredients=["Chicken Wings", "Spicy Breading"])),
  ("Roasted Bone-In Wings, 5 pc", 6.49, "wings-roasted", "Five oven-roasted, seasoned bone-in wings.", dict(ingredients=["Chicken Wings", "Seasoning"])),
  ("Spicy Sweet Chili Wings, 5 pc", 6.49, "wings-spicy-sweet-chili", "Five bone-in wings glazed in sweet and spicy chili sauce.", dict(ingredients=["Chicken Wings", "Sweet Chili Sauce"])),
  ("Hot Honey Boneless Wings, 8 pc", 5.99, "wings-boneless-hot-honey", "White-meat boneless wings coated in hot honey.", dict(ingredients=["White Meat Chicken", "Hot Honey"])),
  ("Chicken Nuggets, 10 pc", 4.99, "chicken-nuggets", "Golden, crispy bite-size chicken nuggets.", dict(ingredients=["Chicken", "Breading"])),
 ]),
 ("Big Bite & Grill", "GRL", FOOD, [
  ("Big Bite Hot Dog", 2.49, "big-bite", "The all-beef 7-Eleven classic, topped your way at the condiment bar.",
   dict(featured=4, headline="Top it your way", ingredients=["Beef Hot Dog", "Bun"])),
  ("Beef Mini Tacos, 8 pc", 3.00, "mini-tacos", "Crispy corn tortillas folded over seasoned beef.", dict(ingredients=["Corn Tortilla", "Seasoned Beef"])),
  ("Potato Wedges", 2.49, "potato-wedges", "Seasoned, crispy potato wedges, made for dipping.", dict(ingredients=["Potato", "Seasoning"])),
 ]),
 ("Sandwiches & Salads", "SAN", FOOD, [
  ("Spicy Chicken Sandwich", 4.99, "spicy-chicken-sandwich", "Crunchy all-white chicken breast fillet with cayenne seasoning.",
   dict(featured=5, headline="Bring the heat", ingredients=["Chicken Breast", "Cayenne Breading", "Pickles", "Bun"])),
  ("Italian Sub, 6 in", 5.99, "italian-sub", "Italian-style deli meats and cheese on a six-inch roll.", dict(ingredients=["Deli Meats", "Cheese", "Sub Roll"])),
  ("Turkey & Cheese Sub, 6 in", 5.99, "turkey-cheese-sub", "Sliced turkey and cheese on a six-inch roll.", dict(ingredients=["Turkey", "Cheese", "Sub Roll"])),
  ("Chicken Salad Sandwich", 4.79, "chicken-salad-sandwich", "Creamy white-meat chicken salad on soft bread.", dict(ingredients=["Chicken", "Celery", "Mayonnaise", "Bread"])),
  ("Egg Salad Sandwich", 4.79, "egg-salad-sandwich", "Creamy egg salad made with Japanese KEWPIE mayonnaise.", dict(ingredients=["Egg", "KEWPIE Mayonnaise", "Bread"])),
  ("Chicken Caesar Salad", 4.99, "chicken-caesar-salad", "Chicken, romaine, shredded parmesan and crunchy croutons.", dict(ingredients=["Chicken", "Romaine", "Parmesan", "Croutons", "Caesar Dressing"])),
 ]),
 ("Fresh Fruit", "FRU", BRK + FOOD, [
  ("Fruit Blend Cup", 4.99, "fruit-cup", "Red grapes with fresh pineapple, cantaloupe and honeydew.", dict(ingredients=["Red Grapes", "Pineapple", "Cantaloupe", "Honeydew"])),
  ("Strawberry Blueberry Parfait", 3.99, "parfait", "Vanilla yogurt layered with strawberries, blueberries and granola.", dict(ingredients=["Vanilla Yogurt", "Strawberries", "Blueberries", "Granola"])),
 ]),
 ("Breakfast", "BRK", BRK, [
  ("Sausage, Egg & Cheese Croissant", 4.29, "sausage-egg-cheese-croissant", "Sausage, egg and melted cheese on a warm, buttery croissant.", dict(ingredients=["Sausage", "Egg", "Cheese", "Croissant"])),
  ("Sausage, Egg & Cheese Waffle Sandwich", 4.29, "waffle-sandwich", "Sausage, egg and cheese between pearl-sugar Belgian waffles.", dict(ingredients=["Sausage", "Egg", "Cheese", "Belgian Waffle"])),
  ("Sausage, Egg & Cheese Muffin", 3.99, "sausage-english-muffin", "Sausage, egg and cheese on a toasted English muffin.", dict(ingredients=["Sausage", "Egg", "Cheese", "English Muffin"])),
  ("Sausage Biscuit", 3.29, "sausage-biscuit", "Savory sausage on a soft, flaky biscuit.", dict(note="BIG DEAL", ingredients=["Sausage", "Biscuit"])),
  ("Maple Sausage, Egg & Cheese Taquito", 2.19, "maple-sausage-taquito", "Maple sausage, egg and cheese rolled and grilled.", dict(ingredients=["Maple Sausage", "Egg", "Cheese", "Tortilla"])),
  ("Mini Spicy Breakfast Empanadas", 2.99, "breakfast-empanadas", "Bite-size pastries with a spicy breakfast filling.", dict(note="BIG DEAL")),
 ]),
 ("Bakery", "BAK", BRK + FOOD, [
  ("Fresh Donut", 1.49, "glazed-donut", "Glazed or chocolate iced, delivered fresh daily.", {}),
  ("Apple Fritter", 2.49, "apple-fritter", "Soft and sweet with a crisp glazed edge.", {}),
  ("Blueberry Muffin", 2.49, "blueberry-muffin", "Light, fluffy and packed with blueberries.", {}),
  ("Brookie", 2.49, "brookie", "Half brownie, half cookie.", {}),
  ("Fudge Brownie", 2.49, "brownie", "Rich fudge brownie full of chocolate chips.", {}),
 ]),
 ("Dips", "DIP", FOOD, [
  ("Heinz BBQ Dip", 0.59, "dip-bbq", "Smoky, sweet barbecue sauce.", {}),
  ("Heinz Buffalo Dip", 0.59, "dip-buffalo", "Hot Buffalo sauce with a kick.", {}),
  ("Heinz Ranch Dip", 0.59, "dip-ranch", "Cool, creamy ranch.", {}),
  ("Heinz Marinara Dip", 0.59, "dip-marinara", "Classic tomato marinara.", {}),
 ]),
 ("Snacks & Candy", "SNK", FOOD, [
  ("Takis Fuego", 2.99, "takis-fuego", "Rolled corn tortilla chips with chili and lime heat.", {}),
  ("Doritos Flamin' Hot Nacho", 2.79, "doritos-flamin-hot", "Nacho cheese tortilla chips with fiery heat.", {}),
  ("7-Select Loco Rollers Chili Lime", 2.29, "loco-rollers", "Rolled tortilla chips with chili and lime.", {}),
  ("7-Select Kettle Chips Spicy Jalapeno", 2.29, "kettle-chips", "Kettle-cooked potato chips with jalapeno.", {}),
  ("7-Select Gummi Peach Rings", 2.49, "gummi-peach-rings", "Soft, sugared peach gummi rings.", {}),
  ("Reese's Peanut Butter Cups King Size", 3.29, "reeses-king", "Milk chocolate cups filled with peanut butter.", {}),
 ]),
 ("Slurpee", "SLP", DRINK, [
  ("Cherry Slurpee", 2.19, "slurpee-cherry", "The classic: frozen, bright red cherry.", dict(featured=6, headline="Sip the classic")),
  ("Blue Raspberry Slurpee", 2.19, "slurpee-blue-raspberry", "Sweet, tangy blue raspberry.", {}),
  ("Coca-Cola Slurpee", 2.19, "slurpee-coca-cola", "Coca-Cola taste, frozen.", {}),
  ("Mango Lemonade Slurpee", 2.19, "slurpee-mango-lemonade", "Ripe mango with a lemonade tang.", {}),
  ("Pina Colada Slurpee", 2.19, "slurpee-pina-colada", "Pineapple and coconut, frozen.", {}),
 ]),
 ("Big Gulp", "GLP", DRINK, [
  ("Lemonade Big Gulp", 1.99, "big-gulp-lemonade", "Ice-cold lemonade in a Big Gulp cup.", {}),
  ("MTN DEW Major Melon Big Gulp", 1.99, "big-gulp-mtn-dew", "Watermelon-flavored MTN DEW over ice.", {}),
  ("Brisk Blood Orange Big Gulp", 1.99, "big-gulp-brisk", "Citrus blood orange Brisk over ice.", {}),
 ]),
 ("Coffee & Cold Drinks", "DRK", BRK + DRINK, [
  ("Fresh Brewed Coffee", 1.99, "coffee-hot", "Hot coffee, brewed fresh through the day.", {}),
  ("Latte", 3.49, "coffee-latte", "Espresso with steamed milk.", {}),
  ("Red Bull Energy Drink", 3.49, "red-bull", "The original energy drink, ice cold.", {}),
  ("7-Select Fusion Energy Cosmic Cherry", 2.49, "fusion-energy", "Cherry-flavored energy drink from 7-Select.", {}),
  ("7-Select Purified Water", 1.49, "water", "Chilled bottled purified water.", {}),
 ]),
 ("Meal Deals", "DEA", DEAL, [
  ("Any 2 Pizza Slices", 5.00, "deal-pizza-slices", "Mix and match any two slices: cheese, pepperoni or meat.", dict(featured=7, note="BIG DEAL", headline="Mix and match")),
  None,   # a withdrawn deal: the gap keeps later SKUs and ids unchanged
  ("5 pc Bone-In Wings", 5.00, "wings-spicy-breaded", "Five bone-in wings in your choice of flavor.", {}),
  ("Large Pizza, Delivered", 6.99, "pizza-pepperoni", "Any whole large pizza, delivered with 7NOW.", {}),
 ]),
 ("Breakfast", "BDL", BRK, [
  ("Coffee & Fresh Bakery", 3.00, "deal-coffee-bakery", "Any large coffee with any fresh bakery item.",
   dict(featured=1, note="YEAH, IT'S A BIG DEAL", headline="The perfect pair")),
 ]),
]


def data_uri(path):
    mime = {".webp": "image/webp", ".png": "image/png"}[path.suffix]
    return f"data:{mime};base64," + base64.b64encode(path.read_bytes()).decode()


def item(n, cat, code, types, seq, name, price, photo, desc, x):
    sku = f"7E-{code}-{seq:03d}"
    ingredients = x.get("ingredients", [])
    offer = x.get("offerPrice")
    return {
        "id": f"7e-{n:03d}", "sku": sku, "brand": BRAND_ID, "name": name, "displayName": name, "productName": name,
        "category": cat, "subCategory": "", "menuTypes": types,
        "description": desc, "shortDescription": desc, "longDescription": desc, "descriptionLanguages": ["en"],
        "price": price, "rrp": f"{price:.2f}", "currency": "$", "currencyLocked": True, "taxClass": "",
        "offerPrice": offer, "offerFrom": "", "offerUntil": "", "offerDescription": x.get("headline") or ("Limited-time offer" if offer else ""),
        "offerRecurrence": None, "showOnMenuBoard": x.get("note", ""), "offers": [],
        "menuBoardNote": "", "menuBoardNoteTemplateId": "default",
        "featured": bool(x.get("featured")), "featurePriority": x.get("featured", ""), "featuredFrom": "", "featuredUntil": "",
        "ingredients": ingredients, "optionGroups": [], "attributes": [], "calories": None, "servings": None,
        "images": [data_uri(ROOT / "images/7-eleven" / f"{photo}.webp")],
        **({"imagesLarge": [data_uri(hero)]} if (hero := ROOT / "images/7-eleven" / f"{photo}-hero.webp").exists() and x.get("featured") else {}),
        "imagesRich": [{"id": f"img-7e-{n:03d}", "type": "image", "variant": "A", "isDefault": True, "name": "", "tags": [],
                        "targeting": [], "rights": {}, "rightsOn": False, "availableForTesting": False,
                        "enhanced": False, "bgRemoved": False, "customEdited": False}],
        "status": "Active", "active": True, "storeMode": "all", "stores": [], "distributionMode": "all",
        "distributionTargeting": [], "lowStockThreshold": None, "priceLog": [], "createdAt": NOW, "updatedAt": NOW,
        "@context": "https://gs1.org/voc/", "@type": "Product",
        "gs1:netPrice": {"@type": "gs1:PriceSpecification", "gs1:price": f"{price:.2f}", "gs1:priceCurrency": "$"},
        "gs1:recipeIngredient": [{"@type": "Product", "productName": i} for i in ingredients], "gs1:customizationOptions": [],
    }


def build():
    items, n = [], 0
    for cat, code, types, rows in MENU:
        for seq, row in enumerate(rows, 1):
            n += 1
            if row:
                items.append(item(n, cat, code, types, seq, *row))
    brand = json.loads((ROOT / "7eleven-boards.json").read_text())
    brand["logo"] = data_uri(ROOT / "images/7-eleven/brand/logo-tile.png")   # square, so it fills the boards' logo slots and reads on green
    brand["icon"] = data_uri(ROOT / "images/7-eleven/brand/icon.png")
    return {
        "@context": "https://gs1.org/voc/", "@type": "ItemList", "schemaVersion": "1.0",
        "description": "7-Eleven US menu import — GS1 VOC compliant. Demo prices in USD ($).",
        "types": [],   # uses the menu types already registered (breakfast, lunch, dinner, drinks, specials)
        "items": items, "categories": list(dict.fromkeys(m[0] for m in MENU)), "exportedAt": NOW, "brands": [brand],
    }


if __name__ == "__main__":
    data = build()
    unknown = SOURCED - {i["sku"] for i in data["items"]}
    assert not unknown, unknown
    (ROOT / "7eleven-import.json").write_text(json.dumps(data, indent=2, ensure_ascii=False))
    print(f"Wrote 7eleven-import.json: {len(data['items'])} items, {len(data['categories'])} categories")
