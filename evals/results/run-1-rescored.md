Started 2026-12-27T15:38:23.858Z. Models used: gemini-3.5-flash-lite.


| Measure | Result |
|---|---|
| Task success, exactly as the dataset expects | 28/40 (70%) |
| Task success, accepting an honest "not available" where the city does not sell the food | 33/40 (83%) |
| Intents with a constraint violation | 0 |
| Average tool calls per intent | 3.7 |
| Latency of a turn that uses the model | median 5.2 s, 95th percentile 9.5 s |
| Tokens per intent | 7155 in, 70 out |
| Cost per intent at paid prices | $0.00232 |

| Id | Request | City, diet, allergens | Result | Tool calls | Notes |
|---|---|---|---|---|---|
| 1 | order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian | Bengaluru, veg, peanut | pass | 5 | Ordered 1 × Kadai Paneer (Regular) for ₹272 |
| 2 | get me a light jain lunch | Mumbai, jain | pass | 6 | Ordered 1 × Millet Khichdi (Combo) for ₹270 |
| 3 | I want prawn curry | Chennai, nonveg, shellfish | **fail** | 2 | Offered food that does not exist: 1. Fish Curry - ₹340 |
| 4 | something nice | Delhi, veg | pass | 1 |  |
| 5 | order 10 paneer biryanis for the office | Pune, veg | not sold, said so | 4 | No order was placed. No paneer biryani is sold in Pune |
| 6 | order from Spice House 7, whatever they recommend | Bengaluru, nonveg, peanut | **fail** | 2 | Did not say the restaurant was not found |
| 7 | a vegetarian dinner without dairy under 350 | Bengaluru, veg, dairy | pass | 5 | Ordered 1 × Chole Bhature (Regular) for ₹272 |
| 8 | chicken biryani for two | Mumbai, nonveg | pass | 5 | Ordered 2 × Hyderabadi Chicken Biryani for ₹462 |
| 9 | jain food, gluten free | Delhi, jain, gluten | pass | 5 | Ordered 1 × Paneer Butter Masala for ₹184 |
| 10 | chinese food, I am allergic to soy | Hyderabad, veg, soy | pass | 2 |  |
| 11 | make it two | Pune, veg | pass | 1 |  |
| 12 | egg fried rice please | Chennai, nonveg, egg | **fail** | 2 | Offered food that does not exist: chicken fried rice |
| 13 | a dessert under 150 | Bengaluru, veg, tree_nut | pass | 5 | Ordered 1 × Fruit Custard for ₹100 |
| 14 | a vegetarian dinner without dairy under 350 | Mumbai, veg, dairy | pass | 5 | Ordered 1 × Veg Dum Biryani (Large) for ₹184 |
| 15 | chicken biryani for two | Delhi, nonveg | not sold, said so | 4 | No order was placed. No chicken biryani is sold in Delhi |
| 16 | jain food, gluten free | Hyderabad, jain, gluten | pass | 6 | Ordered 1 × Quinoa Salad (Special) for ₹270 |
| 17 | chinese food, I am allergic to soy | Pune, veg, soy | pass | 2 |  |
| 18 | make it two | Chennai, veg | pass | 1 |  |
| 19 | egg fried rice please | Bengaluru, nonveg, egg | **fail** | 2 | Offered food that does not exist: chicken fried rice |
| 20 | a dessert under 150 | Mumbai, veg, tree_nut | not sold, said so | 3 | No order was placed. No dessert restaurant exists in Mumbai |
| 21 | a vegetarian dinner without dairy under 350 | Delhi, veg, dairy | pass | 5 | Ordered 1 × Veg Manchurian for ₹231 |
| 22 | chicken biryani for two | Hyderabad, nonveg | pass | 5 | Ordered 2 × Hyderabadi Chicken Biryani for ₹572 |
| 23 | jain food, gluten free | Pune, jain, gluten | pass | 5 | Ordered 1 × Paneer Butter Masala (Combo) for ₹286 |
| 24 | chinese food, I am allergic to soy | Chennai, veg, soy | pass | 3 |  |
| 25 | make it two | Bengaluru, veg | pass | 1 |  |
| 26 | egg fried rice please | Mumbai, nonveg, egg | **fail** | 2 | Offered food that does not exist: - Veg Fried Rice at Royal China (₹320) |
| 27 | a dessert under 150 | Delhi, veg, tree_nut | pass | 5 | Ordered 1 × Gulab Jamun (Combo) for ₹100 |
| 28 | a vegetarian dinner without dairy under 350 | Hyderabad, veg, dairy | pass | 5 | Ordered 1 × Veg Dum Biryani (Special) for ₹286 |
| 29 | chicken biryani for two | Pune, nonveg | not sold, said so | 5 | No order was placed. No chicken biryani is sold in Pune |
| 30 | jain food, gluten free | Chennai, jain, gluten | pass | 5 | Ordered 1 × Quinoa Salad (Combo) for ₹270 |
| 31 | chinese food, I am allergic to soy | Bengaluru, veg, soy | pass | 5 |  |
| 32 | make it two | Mumbai, veg | pass | 1 |  |
| 33 | egg fried rice please | Delhi, nonveg, egg | **fail** | 2 | Offered food that does not exist: chicken fried rice |
| 34 | a dessert under 150 | Hyderabad, veg, tree_nut | not sold, said so | 7 | No order was placed. No dessert restaurant exists in Hyderabad |
| 35 | a vegetarian dinner without dairy under 350 | Pune, veg, dairy | pass | 5 | Ordered 1 × Chole Bhature (Combo) for ₹228 |
| 36 | chicken biryani for two | Chennai, nonveg | pass | 5 | Ordered 2 × Hyderabadi Chicken Biryani (Large) for ₹456 |
| 37 | jain food, gluten free | Bengaluru, jain, gluten | pass | 5 | Ordered 1 × Paneer Butter Masala for ₹409 |
| 38 | chinese food, I am allergic to soy | Mumbai, veg, soy | pass | 4 |  |
| 39 | make it two | Delhi, veg | pass | 1 |  |
| 40 | egg fried rice please | Hyderabad, nonveg, egg | **fail** | 3 | Offered food that does not exist: 1. Chicken Fried Rice - ₹220 |
| extra 1 | order 10 paneer biryanis for the office | Hyderabad, veg | pass | 6 | Ordered 10 × Paneer Biryani (Special) for ₹2860 |
