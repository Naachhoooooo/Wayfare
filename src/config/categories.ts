import { Category } from "../types/domain";

export const CATEGORIES: readonly Category[] = [
  "Food",
  "Travel",
  "Groceries",
  "Stay",
  "Bills",
  "Health",
  "Shopping",
  "Leisure",
  "General",
] as const;

const RAW_KEYWORDS: Record<Exclude<Category, "General">, string[]> = {
  Food: [
    "lunch", "dinner", "breakfast", "food", "cafe", "coffee", "chai", "tea",
    "burger", "shawarma", "shawaya", "snacks", "biryani", "water", "juice",
    "puff", "cutlet", "samosa", "pizza", "meal", "thali", "parotta", "dosa",
    "idli", "mess", "swiggy", "zomato", "khana", "roast", "roll", "chicken",
    "beef", "egg", "eggs", "bakery", "icecream", "cake", "mandi", "kfc",
    "mcd", "dominos", "tiffin", "canteen", "restaurant", "hotel_food", "soda",
  ],
  Travel: [
    "petrol", "fuel", "diesel", "toll", "uber", "ola", "rapido", "auto",
    "taxi", "cab", "flight", "train", "bus", "parking", "metro", "ticket",
    "ksrtc", "redbus", "abhibus", "irctc", "ferry", "bike", "service",
    "puncture", "tyre", "oil", "fastag", "bmtc", "namma", "yatri",
  ],
  Groceries: [
    "groceries", "grocery", "milk", "nandini", "kirana", "sabzi", "veggies",
    "vegetables", "fruits", "banana", "dates", "blinkit", "zepto", "instamart",
    "bigbasket", "supermarket", "dmart", "watercan", "rice", "bread", "curd",
    "onion", "tomato", "salad", "cucumber", "carrot",
  ],
  Stay: [
    "hotel", "resort", "airbnb", "hostel", "room", "stay", "villa", "homestay",
    "lodge", "cottage", "pg", "rent", "deposit_rent", "dorm", "camp", "tent",
  ],
  Bills: [
    "wifi", "broadband", "recharge", "jio", "airtel", "vi", "electricity",
    "eb", "power", "gas", "cylinder", "laundry", "iron", "sim", "subscription",
    "icloud", "spotify", "netflix", "youtube", "domain", "server", "vps",
    "cloudflare", "bill", "emi", "fee", "fees",
  ],
  Health: [
    "medical", "pharmacy", "medicine", "tablet", "doctor", "clinic", "hospital",
    "gym", "creatine", "protein", "whey", "supplement", "shampoo", "facewash",
    "skincare", "cleanser", "barber", "haircut", "salon", "grooming", "dental",
    "lab", "test", "medplus", "apollo", "1mg",
  ],
  Shopping: [
    "amazon", "flipkart", "myntra", "ajio", "shoes", "shirt", "tshirt", "jeans",
    "clothes", "hoodie", "jacket", "watch", "bag", "backpack", "helmet",
    "gloves", "cable", "charger", "earphones", "mouse", "keyboard", "laptop",
    "phone", "case", "gift", "stationary", "book", "books",
  ],
  Leisure: [
    "entry", "scuba", "beach", "party", "club", "drinks", "alcohol", "beer",
    "daru", "movie", "cinema", "pvr", "inox", "bookmyshow", "bowling",
    "boating", "kayak", "museum", "concert", "game", "gaming", "steam", "turf",
    "badminton", "pool_game", "snooker",
  ],
};

// Precompiled O(1) keyword lookup map (built once per isolate boot)
const KEYWORD_MAP = new Map<string, Category>();
for (const [cat, words] of Object.entries(RAW_KEYWORDS) as [Category, string[]][]) {
  for (const w of words) {
    KEYWORD_MAP.set(w, cat);
  }
}

// Emoji -> Category map
const EMOJI_MAP: [string, Category][] = [
  ["🍕", "Food"], ["🍔", "Food"], ["☕", "Food"], ["🍗", "Food"], ["🍜", "Food"], ["🍛", "Food"], ["🥗", "Food"],
  ["⛽", "Travel"], ["🚕", "Travel"], ["🚗", "Travel"], ["🏍", "Travel"], ["🚌", "Travel"], ["🚂", "Travel"], ["✈", "Travel"], ["🚇", "Travel"],
  ["🛒", "Groceries"], ["🥛", "Groceries"], ["🍌", "Groceries"], ["🥦", "Groceries"],
  ["🏨", "Stay"], ["🏠", "Stay"], ["⛺", "Stay"],
  ["💡", "Bills"], ["📶", "Bills"], ["📱", "Bills"], ["🧾", "Bills"],
  ["💊", "Health"], ["🏋", "Health"], ["🩺", "Health"], ["💈", "Health"],
  ["👟", "Shopping"], ["👕", "Shopping"], ["🎒", "Shopping"], ["🎁", "Shopping"],
  ["🎬", "Leisure"], ["🍻", "Leisure"], ["🎮", "Leisure"], ["🏖", "Leisure"],
];

export function isValidCategory(value: string): value is Category {
  return (CATEGORIES as readonly string[]).includes(value);
}

export function normalizeCategory(input: string): Category | null {
  const clean = input.trim().toLowerCase();
  for (const cat of CATEGORIES) {
    if (cat.toLowerCase() === clean) return cat;
  }
  return KEYWORD_MAP.get(clean) ?? null;
}

export function inferCategory(description: string): Category {
  const tokens = description
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean);

  for (const token of tokens) {
    const hit = KEYWORD_MAP.get(token);
    if (hit) return hit;
  }

  for (const [emoji, cat] of EMOJI_MAP) {
    if (description.includes(emoji)) return cat;
  }

  return "General";
}
