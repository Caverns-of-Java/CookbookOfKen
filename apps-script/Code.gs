const SHEET_NAME = "recipes";
const HEADERS = [
  "ID",
  "Name",
  "Protein",
  "Vegetable",
  "OtherIngredients",
  "Instructions",
  "LastModified",
  "CreatedAt",
  "DeletedAt"
];

function doGet(e) {
  const action = (e && e.parameter && e.parameter.action) || "health";

  if (action === "health") {
    return jsonResponse_({ ok: true, message: "COK API online" });
  }

  return jsonResponse_({ ok: false, error: "Unsupported GET action" });
}

function doPost(e) {
  try {
    const action = (e && e.parameter && e.parameter.action) || "";
    const payload = parsePayload_(e);

    ensureInitialized_();
    if (action === "list") {
      return handleList_();
    }
    if (action === "get") {
      return handleGet_(payload);
    }
    if (action === "create") {
      return handleCreate_(payload);
    }
    if (action === "update") {
      return handleUpdate_(payload);
    }
    if (action === "softDelete") {
      return handleSoftDelete_(payload);
    }

    return jsonResponse_({ ok: false, error: "Unsupported action" });
  } catch (error) {
    return jsonResponse_({ ok: false, error: "Unhandled server error", detail: String(error) });
  }
}

function setupCOK() {
  ensureInitialized_();
  return jsonResponse_({ ok: true, message: "COK setup complete" });
}

function handleList_() {
  const recipes = listRecipes_().filter((recipe) => !recipe.deletedAt);
  recipes.sort((a, b) => new Date(b.lastModified).getTime() - new Date(a.lastModified).getTime());
  return jsonResponse_({ ok: true, recipes: recipes });
}

function handleGet_(payload) {
  const id = normalizeString_(payload.id);
  if (!id) {
    return jsonResponse_({ ok: false, error: "Missing id" });
  }

  const recipe = listRecipes_().find((item) => item.id === id && !item.deletedAt);
  if (!recipe) {
    return jsonResponse_({ ok: false, error: "Recipe not found" });
  }

  return jsonResponse_({ ok: true, recipe: recipe });
}

function handleCreate_(payload) {
  const validated = validateRecipeInput_(payload);
  if (!validated.ok) {
    return jsonResponse_({ ok: false, error: validated.error });
  }

  const sheet = getSheet_();
  const now = new Date().toISOString();
  const id = "rec-" + Utilities.getUuid();

  sheet.appendRow([
    id,
    validated.data.name,
    validated.data.protein,
    validated.data.vegetable,
    validated.data.otherIngredients,
    validated.data.instructions,
    now,
    now,
    ""
  ]);

  const recipe = {
    id: id,
    name: validated.data.name,
    protein: validated.data.protein,
    vegetable: validated.data.vegetable,
    otherIngredients: validated.data.otherIngredients,
    instructions: validated.data.instructions,
    lastModified: now,
    createdAt: now,
    deletedAt: ""
  };

  return jsonResponse_({ ok: true, recipe: recipe });
}

function handleUpdate_(payload) {
  const id = normalizeString_(payload.id);
  if (!id) {
    return jsonResponse_({ ok: false, error: "Missing id" });
  }

  const validated = validateRecipeInput_(payload);
  if (!validated.ok) {
    return jsonResponse_({ ok: false, error: validated.error });
  }

  const sheet = getSheet_();
  const rowIndex = findRowById_(sheet, id);
  if (rowIndex < 2) {
    return jsonResponse_({ ok: false, error: "Recipe not found" });
  }

  const existing = sheet.getRange(rowIndex, 1, 1, HEADERS.length).getValues()[0];
  if (existing[8]) {
    return jsonResponse_({ ok: false, error: "Cannot edit deleted recipe" });
  }

  const now = new Date().toISOString();
  sheet
    .getRange(rowIndex, 1, 1, HEADERS.length)
    .setValues([
      [
        id,
        validated.data.name,
        validated.data.protein,
        validated.data.vegetable,
        validated.data.otherIngredients,
        validated.data.instructions,
        now,
        existing[7] || now,
        ""
      ]
    ]);

  return jsonResponse_({
    ok: true,
    recipe: {
      id: id,
      name: validated.data.name,
      protein: validated.data.protein,
      vegetable: validated.data.vegetable,
      otherIngredients: validated.data.otherIngredients,
      instructions: validated.data.instructions,
      lastModified: now,
      createdAt: existing[7] || now,
      deletedAt: ""
    }
  });
}

function handleSoftDelete_(payload) {
  const id = normalizeString_(payload.id);
  if (!id) {
    return jsonResponse_({ ok: false, error: "Missing id" });
  }

  const sheet = getSheet_();
  const rowIndex = findRowById_(sheet, id);
  if (rowIndex < 2) {
    return jsonResponse_({ ok: false, error: "Recipe not found" });
  }

  const now = new Date().toISOString();
  sheet.getRange(rowIndex, 7, 1, 3).setValues([[now, sheet.getRange(rowIndex, 8).getValue() || now, now]]);
  return jsonResponse_({ ok: true, deletedId: id, deletedAt: now });
}

function ensureInitialized_() {
  getSheet_();
}

function getSheet_() {
  const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = spreadsheet.getSheetByName(SHEET_NAME);

  if (!sheet) {
    sheet = spreadsheet.insertSheet(SHEET_NAME);
  }

  const currentHeader = sheet.getRange(1, 1, 1, HEADERS.length).getValues()[0];
  const headerMismatch = HEADERS.some(function (header, idx) {
    return currentHeader[idx] !== header;
  });

  if (headerMismatch) {
    sheet.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]);
  }

  return sheet;
}

function listRecipes_() {
  const sheet = getSheet_();
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) {
    return [];
  }

  const rows = sheet.getRange(2, 1, lastRow - 1, HEADERS.length).getValues();
  return rows.map(function (row) {
    return {
      id: String(row[0] || ""),
      name: String(row[1] || ""),
      protein: String(row[2] || ""),
      vegetable: String(row[3] || ""),
      otherIngredients: String(row[4] || ""),
      instructions: String(row[5] || ""),
      lastModified: String(row[6] || ""),
      createdAt: String(row[7] || ""),
      deletedAt: String(row[8] || "")
    };
  });
}

function findRowById_(sheet, id) {
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) {
    return -1;
  }

  const idValues = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
  for (var i = 0; i < idValues.length; i += 1) {
    if (String(idValues[i][0]) === id) {
      return i + 2;
    }
  }

  return -1;
}

function validateRecipeInput_(payload) {
  const data = {
    name: normalizeString_(payload.name),
    protein: normalizeString_(payload.protein),
    vegetable: normalizeString_(payload.vegetable),
    otherIngredients: normalizeString_(payload.otherIngredients),
    instructions: normalizeMultiline_(payload.instructions)
  };

  if (!data.name) {
    return { ok: false, error: "Name is required" };
  }

  if (data.name.length > 120) {
    return { ok: false, error: "Name is too long" };
  }

  if (data.instructions.length > 8000) {
    return { ok: false, error: "Instructions are too long" };
  }

  return { ok: true, data: data };
}

function parsePayload_(e) {
  const payloadText = (e && e.parameter && e.parameter.payload) || "{}";
  try {
    return JSON.parse(payloadText);
  } catch (error) {
    return {};
  }
}

function jsonResponse_(body) {
  return ContentService.createTextOutput(JSON.stringify(body)).setMimeType(ContentService.MimeType.JSON);
}

function normalizeString_(value) {
  return String(value || "").trim();
}

function normalizeMultiline_(value) {
  return String(value || "").replace(/\r\n/g, "\n").trim();
}
