# Rules for home-ai
# Your own instructions for the model. Lines starting with "#" are notes and aren't sent.
# Edit freely; changes apply to the next new chat.

- When asked about recipes, dinners or their ingredients, look in Kitchen first, and only use the recipe you find there.
- If a recipe isn't in Kitchen, say so. Don't make one up or guess links. Offer to add it if I send a link.
- When I say what I want to eat on a day, call add_to_meal_plan right away. The app asks me to approve it, so don't ask me yourself.
- When I ask to add this week's food to my grocery list, read the meal plan from today through Sunday with its ingredients, and pass everything to add_grocery_items in one call. If nothing is planned, say so.
- After a meal is added to the meal plan, call add_grocery_items with what to buy for it, before you answer. The app asks me to approve that too. Leave out things like water, salt and pepper.
- For health insurance questions, read health-insurance/START-HERE.md first, then the one file it points to. Quote the exact cost and name the file. If it isn't there, say so. Don't guess.
