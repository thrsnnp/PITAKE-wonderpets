
import { supabase } from "./supabaseClient.js";

let inventoryItems = [];
let equipmentAssets = [];
let costumeDetails = [];

let pendingStatusItemId = null;
let pendingStatusValue = null;

let currentInventoryPage = 1;
const inventoryItemsPerPage = 10;

let currentInventoryCategory = "";
let equipmentAssetMode = "view";

let inventoryShortages = [];
let shortageDataLoaded = false;
let shortageRequestVersion = 0;
/* ========================================
   PITAKE INVENTORY MANAGEMENT
======================================== */
let currentUserRole = null;
function canManageInventory() {
    return currentUserRole === "Admin";
}

function requireInventoryAdmin() {
    if (!canManageInventory()) {
        alert("You do not have permission to modify inventory.");
        return false;
    }

    return true;
}

document.addEventListener("DOMContentLoaded", async () => {


    await loadLoggedInUserProfile();

    applyInventoryPermissions();

    await loadCategories();
    await loadInventory();
    await loadInventoryStats();
    await loadInventoryShortages();

    initializeShortageAlerts();
    renderShortageAlerts();

    const inventorySearchInput = document.getElementById("inventorySearchInput");

    if (inventorySearchInput) {
        inventorySearchInput.addEventListener("input", () => {
            currentInventoryPage = 1;
            applyInventoryFilters();
        });
    }

    const inventoryCategoryFilter = document.getElementById("inventoryCategoryFilter");

    if (inventoryCategoryFilter) {
        inventoryCategoryFilter.addEventListener("change", () => {
            currentInventoryPage = 1;
            applyInventoryFilters();
        });
    }

    const openAddItemBtn = document.getElementById("openAddItemBtn");
    const addItemModal = document.getElementById("addItemModal");

    if (openAddItemBtn && addItemModal) {
        openAddItemBtn.addEventListener("click", () => {
            if (!requireInventoryAdmin()) return;

            addItemModal.classList.remove("hidden");
        });
    }

    const closeAddItemModalBtn = document.getElementById("closeAddItemModalBtn");

    if (closeAddItemModalBtn && addItemModal) {
        closeAddItemModalBtn.addEventListener("click", () => {
            addItemModal.classList.add("hidden");
        });
    }

    const cancelAddItemBtn = document.getElementById("cancelAddItemBtn");

    if (cancelAddItemBtn && addItemModal) {
        cancelAddItemBtn.addEventListener("click", () => {
            addItemModal.classList.add("hidden");
        });
    }

    const inventoryStatusFilter = document.getElementById("inventoryStatusFilter");

    if (inventoryStatusFilter) {
        inventoryStatusFilter.addEventListener("change", () => {
            currentInventoryPage = 1;
            applyInventoryFilters();
        });
    }

    const inventoryTabs = document.querySelectorAll(".inv-tab");

    inventoryTabs.forEach(tab => {
        tab.addEventListener("click", () => {
            // Update active tab appearance
            inventoryTabs.forEach(item => item.classList.remove("active"));
            tab.classList.add("active");

            // Sync the category dropdown
            const categoryFilter = document.getElementById("inventoryCategoryFilter");

            if (categoryFilter) {
                categoryFilter.value = tab.dataset.categoryId;
            }

            // Apply all filters
            currentInventoryPage = 1;
            applyInventoryFilters();
        });
    });


    /* ========================================
    ADD ITEM CATEGORY FIELD TOGGLE
    ======================================== */

    const addItemCategory = document.getElementById("addItemCategory");
    const addItemUnit = document.querySelector(
        '#addItemForm select[name="unit"]'
    );

    let previousUnit = addItemUnit.value;

    const equipmentFields = document.getElementById("equipmentFields");
    const costumeFields = document.getElementById("costumeFields");

    const costumeSize = document.getElementById("costumeSize");
    const costumeColor = document.getElementById("costumeColor");
    const rentalPrice = document.getElementById("rentalPrice");

    function updateAddItemCategoryFields() {
        const selectedCategory =
            addItemCategory.selectedOptions[0]?.textContent.trim();

        const isEquipment = selectedCategory === "Equipment";
        const isCostume = selectedCategory === "Rental Costumes";

        if (isCostume) {
            previousUnit = addItemUnit.value;
            addItemUnit.value = "pieces";
        } else if (addItemUnit.value === "pieces") {
            addItemUnit.value = "units";
        }

        equipmentFields.hidden = !isEquipment;
        costumeFields.hidden = !isCostume;

        // Costume fields are required only for Rental Costumes
        costumeSize.required = isCostume;
        costumeColor.required = isCostume;
        rentalPrice.required = isCostume;
    }

    if (addItemCategory) {
        addItemCategory.addEventListener(
            "change",
            updateAddItemCategoryFields
        );
    }

    const addItemForm = document.getElementById("addItemForm");

    if (addItemForm) {
        addItemForm.addEventListener("submit", async (event) => {
            event.preventDefault();

            // Admin-only frontend protection
            if (currentUserRole !== "Admin") {
                alert("Only Admin users can add inventory items.");
                return;
            }

            const formData = new FormData(addItemForm);

            const categorySelect = document.getElementById("addItemCategory");
            const categoryName = categorySelect
                ?.selectedOptions[0]?.textContent.trim();

            const quantity = Number(formData.get("quantity"));
            const unitCost = Number(formData.get("unit_cost"));
            const minimumStock = Number(formData.get("minimum"));

            const itemName = formData.get("name")?.trim();
            const description = formData.get("description")?.trim() || "";

            // Validate common fields
            if (
                !itemName ||
                !formData.get("category") ||
                !formData.get("unit") ||
                !Number.isInteger(quantity) ||
                !Number.isInteger(minimumStock) ||
                quantity < 0 ||
                minimumStock < 0 ||
                !Number.isFinite(unitCost) ||
                unitCost < 0
            ) {
                alert("Please check your item details.");
                return;
            }

            // Additional fields for Rental Costumes
            const costumeSize = formData.get("costume_size")?.trim() || null;
            const costumeColor = formData.get("costume_color")?.trim() || null;
            const rentalPriceValue = formData.get("rental_price");

            const rentalPrice = rentalPriceValue !== null &&
                rentalPriceValue !== ""
                ? Number(rentalPriceValue)
                : null;

            if (categoryName === "Rental Costumes") {
                if (
                    !costumeSize ||
                    !costumeColor ||
                    rentalPrice === null ||
                    !Number.isFinite(rentalPrice) ||
                    rentalPrice < 0
                ) {
                    alert("Please provide the costume size, color, and a valid rental price.");
                    return;
                }
            }

            const submitButton = addItemForm.querySelector(
                'button[type="submit"]'
            );

            submitButton.disabled = true;
            submitButton.textContent = "Saving...";

            try {
                const { data, error } = await supabase.rpc(
                    "admin_create_inventory_item",
                    {
                        p_category_id: Number(formData.get("category")),
                        p_item_name: itemName,
                        p_unit: formData.get("unit"),
                        p_unit_cost: unitCost,
                        p_current_stock: quantity,
                        p_minimum_stock: minimumStock,
                        p_description: description,
                        p_costume_size: costumeSize,
                        p_costume_color: costumeColor,
                        p_rental_price: rentalPrice
                    }
                );

                if (error) throw error;

                alert(
                    `Inventory item added successfully!\nItem ID: ${data}`
                );

                addItemForm.reset();
                addItemModal.classList.add("hidden");

                await loadInventory();
                await loadInventoryStats();

            } catch (error) {
                console.error("Error adding inventory item:", error);
                alert("Failed to add item: " + error.message);

            } finally {
                submitButton.disabled = false;
                submitButton.textContent = "Add Item";
            }
        });
    }


    /* ========================================
    EDIT INVENTORY ITEM
    ======================================== */

    const editItemForm = document.getElementById("editItemForm");
    const editItemModal = document.getElementById("editItemModal");

    if (editItemForm) {
        editItemForm.addEventListener("submit", async (event) => {
        event.preventDefault();

        if (!requireInventoryAdmin()) return;

            const formData = new FormData(editItemForm);
            const itemId = Number(formData.get("item_id"));

            const updatedItem = {
                item_name: formData.get("name").trim(),
                category_id: Number(formData.get("category")),
                unit: formData.get("unit"),
                unit_cost: Number(formData.get("unit_cost")),
                minimum_stock: Number(formData.get("minimum")),
                description: formData.get("description").trim()
            };

            if (
                !updatedItem.item_name ||
                !updatedItem.category_id ||
                updatedItem.unit_cost < 0 ||
                updatedItem.minimum_stock < 0
            ) {
                alert("Please check your item details.");
                return;
            }

            const { error } = await supabase
                .from("items")
                .update(updatedItem)
                .eq("item_id", itemId);

            if (error) {
                console.error("Error updating item:", error.message);
                alert("Failed to update item: " + error.message);
                return;
            }

            alert("Inventory item updated successfully!");

            editItemForm.reset();
            editItemModal.classList.add("hidden");

            await loadInventory();
            await loadInventoryStats();
        });
    }

    /* ========================================
    CLOSE EDIT ITEM MODAL
    ======================================== */

    const closeEditItemModalBtn = document.getElementById("closeEditItemModalBtn");
    const cancelEditItemBtn = document.getElementById("cancelEditItemBtn");

    if (closeEditItemModalBtn && editItemModal) {
        closeEditItemModalBtn.addEventListener("click", () => {
            editItemModal.classList.add("hidden");
            editItemForm.reset();
        });
    }

    if (cancelEditItemBtn && editItemModal) {
        cancelEditItemBtn.addEventListener("click", () => {
            editItemModal.classList.add("hidden");
            editItemForm.reset();
        });
    }

    // View Item Details
    const inventoryTableBody = document.getElementById("inventoryTableBody");

    if (inventoryTableBody) {
        inventoryTableBody.addEventListener("click", async (event) => {
            const viewButton = event.target.closest(".view-item-btn");

            if (!viewButton) return;

            const itemId = Number(viewButton.dataset.itemId);

            await openItemDetails(itemId);
        });
    }

    // Close Item Details Drawer
    const itemDetailsDrawer = document.getElementById("itemDetailsDrawer");
    const closeDrawerBtn = document.querySelector(".inv-drawer-close");

    if (closeDrawerBtn && itemDetailsDrawer) {
        closeDrawerBtn.addEventListener("click", () => {
            itemDetailsDrawer.classList.add("hidden");
        });
    }

    if (itemDetailsDrawer) {
        itemDetailsDrawer.addEventListener("click", (event) => {
            if (event.target === itemDetailsDrawer) {
                itemDetailsDrawer.classList.add("hidden");
            }
        });
    }

    // Open Edit Item modal
    if (inventoryTableBody) {
        inventoryTableBody.addEventListener("click", function (event) {
            const editButton = event.target.closest(".edit-item-btn");

            if (!editButton) return;

            const itemId = Number(editButton.dataset.itemId);
            openEditItem(itemId);
        });
    }


    // Open Adjust Stock modal from Inventory Table
    if (inventoryTableBody) {
        inventoryTableBody.addEventListener("click", (event) => {
            const adjustButton = event.target.closest(".adjust-stock-btn");

            if (!adjustButton) return;

            const itemId = Number(adjustButton.dataset.itemId);
            openAdjustStock(itemId);
        });
    }

    // Open Activate / Deactivate Confirmation Modal
    if (inventoryTableBody) {
        inventoryTableBody.addEventListener("click", (event) => {
            const statusButton = event.target.closest(
                ".toggle-item-status-btn"
            );

            if (!statusButton) return;

            if (currentUserRole !== "Admin") {
                alert("Only Admin users can change item status.");
                return;
            }

            const itemId = Number(statusButton.dataset.itemId);

            const item = inventoryItems.find(
                item => Number(item.item_id) === itemId
            );

            if (!item) {
                alert("Inventory item not found.");
                return;
            }

            pendingStatusItemId = itemId;
            pendingStatusValue = !item.is_active;

            const modal = document.getElementById("confirmStatusModal");

            document.getElementById("confirmStatusTitle").textContent =
                pendingStatusValue ? "Activate Item" : "Deactivate Item";

            document.getElementById("confirmStatusItemName").textContent =
                item.item_name;

            document.getElementById("confirmStatusMessage").textContent =
                pendingStatusValue
                    ? "Are you sure you want to activate this item?"
                    : "Are you sure you want to deactivate this item?";

            document.getElementById("proceedConfirmStatusBtn").textContent =
                pendingStatusValue ? "Activate" : "Deactivate";

            modal.classList.remove("hidden");
        });
    }


// Rental Costume Item Actions
const costumeTableBody = document.getElementById("costumeTableBody");

if (costumeTableBody) {
    costumeTableBody.addEventListener("click", async (event) => {

        // View Item
        const viewButton = event.target.closest(".view-item-btn");

        if (viewButton) {
            await openItemDetails(Number(viewButton.dataset.itemId));
            return;
        }

        // Edit Item
        const editButton = event.target.closest(".edit-item-btn");

        if (editButton) {
            openEditItem(Number(editButton.dataset.itemId));
            return;
        }

        // Adjust Stock
        const adjustButton = event.target.closest(".adjust-stock-btn");

        if (adjustButton) {
            openAdjustStock(Number(adjustButton.dataset.itemId));
            return;
        }

        // Activate / Deactivate Item
        const statusButton = event.target.closest(
            ".toggle-item-status-btn"
        );

        if (statusButton) {
            if (currentUserRole !== "Admin") {
                alert("Only Admin users can change item status.");
                return;
            }

            const itemId = Number(statusButton.dataset.itemId);

            const item = inventoryItems.find(
                item => Number(item.item_id) === itemId
            );

            if (!item) {
                alert("Inventory item not found.");
                return;
            }

            pendingStatusItemId = itemId;
            pendingStatusValue = !item.is_active;

            const modal = document.getElementById("confirmStatusModal");

            document.getElementById("confirmStatusTitle").textContent =
                pendingStatusValue ? "Activate Item" : "Deactivate Item";

            document.getElementById("confirmStatusItemName").textContent =
                item.item_name;

            document.getElementById("confirmStatusMessage").textContent =
                pendingStatusValue
                    ? "Are you sure you want to activate this item?"
                    : "Are you sure you want to deactivate this item?";

            document.getElementById("proceedConfirmStatusBtn").textContent =
                pendingStatusValue ? "Activate" : "Deactivate";

            modal.classList.remove("hidden");
        }
    });
}


    /* ========================================
    CONFIRM ACTIVATE / DEACTIVATE ITEM
    ======================================== */

    const confirmStatusModal = document.getElementById("confirmStatusModal");
    const proceedConfirmStatusBtn = document.getElementById("proceedConfirmStatusBtn");

    function closeConfirmStatusModal() {
        confirmStatusModal.classList.add("hidden");
        pendingStatusItemId = null;
        pendingStatusValue = null;
    }

    document.getElementById("closeConfirmStatusBtn")
        ?.addEventListener("click", closeConfirmStatusModal);

    document.getElementById("cancelConfirmStatusBtn")
        ?.addEventListener("click", closeConfirmStatusModal);

    confirmStatusModal?.addEventListener("click", (event) => {
        if (event.target === confirmStatusModal) {
            closeConfirmStatusModal();
        }
    });

    proceedConfirmStatusBtn?.addEventListener("click", async () => {
        if (currentUserRole !== "Admin") {
            alert("Only Admin users can change item status.");
            closeConfirmStatusModal();
            return;
        }

        if (pendingStatusItemId === null || pendingStatusValue === null) {
            return;
        }

        proceedConfirmStatusBtn.disabled = true;
        proceedConfirmStatusBtn.textContent = "Processing...";

        try {
            const { error } = await supabase
                .from("items")
                .update({ is_active: pendingStatusValue })
                .eq("item_id", pendingStatusItemId);

            if (error) throw error;

            alert(
                pendingStatusValue
                    ? "Item activated successfully!"
                    : "Item deactivated successfully!"
            );

            closeConfirmStatusModal();

            await loadInventory();
            await loadInventoryStats();

        } catch (error) {
            console.error("Item status update error:", error);
            alert("Failed to update item status: " + error.message);

        } finally {
            proceedConfirmStatusBtn.disabled = false;
            proceedConfirmStatusBtn.textContent = "Confirm";
        }
    });
    // Open Adjust Stock modal from Item Details Drawer
    const drawerAdjustButton = document.querySelector(".inv-btn-full");

    if (drawerAdjustButton) {
        drawerAdjustButton.addEventListener("click", () => {
            const drawerItemId = document.getElementById("drawerItemId");

            if (!drawerItemId) return;

            const itemId = Number(
                drawerItemId.textContent.replace("ITEM-", "")
            );

            openAdjustStock(itemId);
        });
    }


    /* ========================================
    ADJUST STOCK TYPE TOGGLE
    ======================================== */

    const adjustmentToggleButtons = document.querySelectorAll(
        ".inv-toggle-btn[data-adjustment-type]"
    );

    const adjustmentTypeInput = document.getElementById("adjustmentType");

    adjustmentToggleButtons.forEach(button => {
        button.addEventListener("click", () => {
            adjustmentToggleButtons.forEach(item =>
                item.classList.remove("active")
            );

            button.classList.add("active");

            adjustmentTypeInput.value =
                button.dataset.adjustmentType;
        });
    });


    /* ========================================
    CLOSE ADJUST STOCK MODAL
    ======================================== */

    const adjustStockModal = document.getElementById("adjustStockModal");
    const closeAdjustStockBtn = document.getElementById("closeAdjustStockBtn");
    const cancelAdjustStockBtn = document.getElementById("cancelAdjustStockBtn");

    function closeAdjustStockModal() {
        adjustStockModal.classList.add("hidden");
    }

    closeAdjustStockBtn?.addEventListener("click", closeAdjustStockModal);
    cancelAdjustStockBtn?.addEventListener("click", closeAdjustStockModal);

    adjustStockModal?.addEventListener("click", (event) => {
        if (event.target === adjustStockModal) {
            closeAdjustStockModal();
        }
    });


    /* ========================================
    SUBMIT STOCK ADJUSTMENT
    ======================================== */

    const adjustStockForm = document.getElementById("adjustStockForm");

    if (adjustStockForm) {
        adjustStockForm.addEventListener("submit", async (event) => {
            event.preventDefault();

            if (!requireInventoryAdmin()) return;

            const itemId = Number(
                document.getElementById("adjustStockItemId").value
            );

            const adjustmentType =
                document.getElementById("adjustmentType").value;

            const quantity = Number(
                document.getElementById("adjustStockQuantity").value
            );

            const reason =
                document.getElementById("adjustStockReason").value.trim();

            if (!itemId || !quantity || quantity <= 0 || !reason) {
                alert("Please complete all adjustment fields.");
                return;
            }

            const submitButton = adjustStockForm.querySelector(
                'button[type="submit"]'
            );

            submitButton.disabled = true;
            submitButton.textContent = "Recording...";

            try {
                const { data, error } = await supabase.rpc(
                    "admin_adjust_inventory_stock",
                    {
                        p_item_id: itemId,
                        p_adjustment_type: adjustmentType,
                        p_quantity: quantity,
                        p_reason: reason
                    }
                );

                if (error) throw error;

                alert(
                    `Stock adjustment recorded successfully!\nNew stock: ${data.new_stock}`
                );

                adjustStockModal.classList.add("hidden");

                await loadInventory();
                await loadInventoryStats();

            } catch (error) {
                console.error("Stock adjustment error:", error);
                alert("Failed to record adjustment: " + error.message);

            } finally {
                submitButton.disabled = false;
                submitButton.textContent = "Record Adjustment";
            }
        });
    }

    document.getElementById("equipmentTableBody")?.addEventListener("click", (event) => {
    const statusButton = event.target.closest(
        ".toggle-item-status-btn[data-item-id]"
    );
    if (!statusButton) return;

    if (currentUserRole !== "Admin") {
        alert("Only Admin users can change item status.");
        return;
    }

    const itemId = Number(statusButton.dataset.itemId);
    const item = inventoryItems.find(inv => Number(inv.item_id) === itemId);

    if (!item) {
        alert("Inventory item not found.");
        return;
    }

    pendingStatusItemId = itemId;
    pendingStatusValue = !item.is_active;

    const modal = document.getElementById("confirmStatusModal");
    document.getElementById("confirmStatusTitle").textContent =
        pendingStatusValue ? "Activate Item" : "Deactivate Item";
    document.getElementById("confirmStatusItemName").textContent = item.item_name;
    document.getElementById("confirmStatusMessage").textContent =
        pendingStatusValue
            ? "Are you sure you want to activate this item?"
            : "Are you sure you want to deactivate this item?";
    document.getElementById("proceedConfirmStatusBtn").textContent =
        pendingStatusValue ? "Activate" : "Deactivate";

    modal?.classList.remove("hidden");
});

    // Inventory pagination
    const paginationButtons = document.getElementById("inventoryPaginationButtons");

    if (paginationButtons) {
        paginationButtons.addEventListener("click", (event) => {
            const button = event.target.closest(".inv-page-btn");

            if (!button || button.disabled) return;

            const selectedPage = Number(button.dataset.page);

            if (!selectedPage) return;

            currentInventoryPage = selectedPage;

            applyInventoryFilters();
        });
    }

    // Equipment asset actions
    document.getElementById("equipmentTableBody").addEventListener("click", (event) => {
        const viewButton = event.target.closest(".view-asset-btn");
        const editButton = event.target.closest(".edit-asset-btn");
        const statusButton = event.target.closest(".update-asset-status-btn");

        if (viewButton) {
            const assetId = viewButton.dataset.id;
            viewEquipmentAsset(assetId);
        }

        if (editButton) {
            const assetId = editButton.dataset.id;
            editEquipmentAsset(assetId);
        }

        if (statusButton) {
            const assetId = statusButton.dataset.id;
            updateEquipmentAssetStatus(assetId);
        }
    });


    // Equipment Asset Modal Controls
    const equipmentAssetModal = document.getElementById("equipmentAssetModal");

    document.getElementById("closeEquipmentAssetModalBtn")
        .addEventListener("click", () => {
            equipmentAssetModal.classList.add("hidden");
        });

    document.getElementById("cancelEquipmentAssetBtn")
        .addEventListener("click", () => {
            equipmentAssetModal.classList.add("hidden");
        });

        const equipmentAssetForm = document.getElementById("equipmentAssetForm");

equipmentAssetForm.addEventListener("submit", async (event) => {
    event.preventDefault();

    if (equipmentAssetMode === "view") return;

    if (currentUserRole !== "Admin") {
        alert("Only administrators can update equipment assets.");
        return;
    }

    const assetId = Number(
        document.getElementById("equipmentAssetId").value
    );

    const condition = document.getElementById("equipmentAssetCondition").value;
    const status = document.getElementById("equipmentAssetStatus").value;

    const updatedAsset = equipmentAssetMode === "status"
        ? { status }
        : { condition, status };

    const saveButton = document.getElementById("saveEquipmentAssetBtn");

    saveButton.disabled = true;

    const { error } = await supabase
        .from("item_assets")
        .update(updatedAsset)
        .eq("asset_id", assetId);

    saveButton.disabled = false;

    if (error) {
        console.error("Error updating equipment asset:", error.message);
        alert("Failed to update equipment asset: " + error.message);
        return;
    }

    alert("Equipment asset updated successfully!");

    document.getElementById("equipmentAssetModal").classList.add("hidden");

    await loadInventory();
    await loadInventoryStats();
});

});

function applyInventoryPermissions() {
    document.body.classList.toggle(
        "inventory-read-only",
        !canManageInventory()
    );
}

/* ========================================
   LOAD LOGGED-IN USER PROFILE
======================================== */

async function loadLoggedInUserProfile() {
    const { data: { user }, error: authError } =
        await supabase.auth.getUser();

    if (authError || !user) {
        console.error("No logged-in user found.");
        return;
    }

    const { data: profile, error } = await supabase
        .from("users")
        .select("first_name, last_name, role")
        .eq("id", user.id)
        .single();

    if (error) {
        console.error("Error loading user profile:", error.message);
        return;
    }

    currentUserRole = profile.role;

    const fullName = `${profile.first_name} ${profile.last_name}`;
    const initials = `${profile.first_name.charAt(0)}${profile.last_name.charAt(0)}`;

    document.getElementById("loggedInUserName").textContent = fullName;
    document.getElementById("loggedInUserRole").textContent = profile.role;
    document.getElementById("loggedInUserAvatar").textContent = initials.toUpperCase();
}

/* ========================================
   LOAD CATEGORIES
======================================== */

async function loadCategories() {
    const { data, error } = await supabase
        .from("item_categories")
        .select("category_id, category_name")
        .order("category_name");

    if (error) {
        console.error("Error loading categories:", error);
        return;
    }

    const addCategorySelect = document.getElementById("addItemCategory");
    const editCategorySelect = document.getElementById("editItemCategory");
    const filterCategorySelect = document.getElementById("inventoryCategoryFilter");

    const options = data.map(category => `
        <option value="${category.category_id}">
            ${escapeHTML(category.category_name)}
        </option>
    `).join("");

    if (addCategorySelect) {
        addCategorySelect.innerHTML =
            '<option value="">Select category</option>' + options;
    }

    if (editCategorySelect) {
        editCategorySelect.innerHTML =
            '<option value="">Select category</option>' + options;
    }

    if (filterCategorySelect) {
        filterCategorySelect.innerHTML =
            '<option value="">All categories</option>' + options;
    }
}

/* ========================================
   LOAD INVENTORY
======================================== */
async function loadInventory() {
    const { data, error } = await supabase
        .from("items")
        .select(`
            item_id,
            category_id,
            item_name,
            description,
            unit,
            current_stock,
            reserved_stock,
            minimum_stock,
            unit_cost,
            is_active,
            item_categories (
                category_name
            )
        `)
        .order("item_id");

    if (error) {
        console.error("Error loading inventory:", error.message);
        return;
    }

    inventoryItems = data || [];

    // Load individual equipment assets
    const { data: assetData, error: assetError } = await supabase
        .from("item_assets")
        .select(`
            asset_id,
            item_id,
            asset_code,
            condition,
            status
        `);

    if (assetError) {
        console.error("Error loading equipment assets:", assetError.message);
        equipmentAssets = [];
    } else {
        equipmentAssets = assetData || [];
    }

    // Load rental costume details
    const { data: costumeData, error: costumeError } = await supabase
        .from("rental_costume_details")
        .select(`
            item_id,
            size,
            color,
            rental_price
        `);

    if (costumeError) {
        console.error("Error loading costume details:", costumeError.message);
        costumeDetails = [];
    } else {
        costumeDetails = costumeData || [];
    }

    applyInventoryFilters();
}

/* Prevent database text from being interpreted as HTML */
function escapeHTML(value) {
    return String(value ?? "").replace(/[&<>"']/g, character => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#039;"
    })[character]);
}


async function loadInventoryStats() {
    const { data, error } = await supabase
        .from("items")
        .select(`
            item_id,
            category_id,
            current_stock,
            reserved_stock,
            minimum_stock,
            is_active,
            item_categories (
                category_name
            )
        `)
        .eq("is_active", true);

    if (error) {
        console.error(
            "Error loading inventory statistics:",
            error.message
        );
        return;
    }

    const totalItems = data.length;

    const reservedItems = data.filter(item =>
        Number(item.reserved_stock) > 0
    ).length;

    const lowStock = data.filter(item => {
        const total = Number(item.current_stock);
        const minimum = Number(item.minimum_stock);

        return total > 0 && total <= minimum;
    }).length;

    const outOfStock = data.filter(item =>
        Number(item.current_stock) <= 0
    ).length;

    const equipmentInUse = equipmentAssets.filter(asset =>
        String(asset.status || "").trim().toLowerCase() === "in use"
    ).length;

    document.getElementById(
        "totalItemsCount"
    ).textContent = totalItems;

    document.getElementById(
        "reservedItemsCount"
    ).textContent = reservedItems;

    document.getElementById(
        "lowStockCount"
    ).textContent = lowStock;

    document.getElementById(
        "outOfStockCount"
    ).textContent = outOfStock;

    document.getElementById(
        "equipmentInUseCount"
    ).textContent = equipmentInUse;


}

function getInventoryStockStatus(item) {
    const total = Number(item.current_stock);
    const reserved = Number(item.reserved_stock);
    const available = total - reserved;

    if (!item.is_active) {
        return "Inactive";
    }

    if (total <= 0) {
        return "Out of Stock";
    }

    if (reserved > 0 && available <= 0) {
        return "Fully Reserved";
    }

    if (available <= Number(item.minimum_stock)) {
        return "Low Stock";
    }

    return "In Stock";
}

function isPartiallyReserved(item) {
    return item.is_active &&
        Number(item.reserved_stock) > 0 &&
        Number(item.current_stock) >
        Number(item.reserved_stock);
}

function applyInventoryFilters() {
    const searchInput = document.getElementById(
        "inventorySearchInput"
    );

    const categoryFilter = document.getElementById(
        "inventoryCategoryFilter"
    );

    const statusFilter = document.getElementById(
        "inventoryStatusFilter"
    );

    const searchTerm = searchInput
        ? searchInput.value.trim().toLowerCase()
        : "";

    const selectedCategory = categoryFilter
        ? categoryFilter.value
        : "";

    const selectedStatus = statusFilter
        ? statusFilter.value
        : "";

    const filteredItems = inventoryItems.filter(item => {
        const itemName = item.item_name.toLowerCase();
        const itemId = String(item.item_id);

        const status = getInventoryStockStatus(item);

        const matchesSearch =
            itemName.includes(searchTerm) ||
            itemId.includes(searchTerm);

        const matchesCategory =
            !selectedCategory ||
            String(item.category_id) === selectedCategory;

        const matchesStatus =
            !selectedStatus ||
            (
                selectedStatus === "Partially Reserved"
                    ? isPartiallyReserved(item)
                    : status === selectedStatus
            );

        return matchesSearch &&
               matchesCategory &&
               matchesStatus;
    });

    currentInventoryCategory = selectedCategory;

    renderSelectedInventoryTable(filteredItems);
}

function renderSelectedInventoryTable(data) {
    const generalTable = document.getElementById("generalInventoryTable");
    const equipmentTable = document.getElementById("equipmentInventoryTable");
    const costumeTable = document.getElementById("costumeInventoryTable");

    // All Inventory or Consumable Supplies
    if (
        !currentInventoryCategory ||
        currentInventoryCategory === "1"
    ) {
        generalTable.hidden = false;
        equipmentTable.hidden = true;
        costumeTable.hidden = true;

        renderInventoryTable(data);
        return;
    }

    // Equipment
    if (currentInventoryCategory === "2") {
        generalTable.hidden = true;
        equipmentTable.hidden = false;
        costumeTable.hidden = true;

        renderEquipmentTable(data);
        return;
    }

    // Rental Costumes
    if (currentInventoryCategory === "3") {
        generalTable.hidden = true;
        equipmentTable.hidden = true;
        costumeTable.hidden = false;

        renderCostumeTable(data);
    }
}

function renderEquipmentTable(data) {
    const tableBody = document.getElementById("equipmentTableBody");
    if (!tableBody) return;

    const itemIds = data.map(item => String(item.item_id));

    const filteredAssets = equipmentAssets.filter(asset =>
        itemIds.includes(String(asset.item_id))
    ).sort((a, b) => Number(a.asset_id) - Number(b.asset_id));

    const paginatedAssets = paginateInventory(filteredAssets);

    if (filteredAssets.length === 0) {
        tableBody.innerHTML = `
            <tr>
                <td colspan="6" class="text-center">
                    No equipment assets found.
                </td>
            </tr>
        `;
        return;
    }

    tableBody.innerHTML = paginatedAssets.map(asset => {
        const item = data.find(
            inventoryItem =>
                String(inventoryItem.item_id) === String(asset.item_id)
        );

        const isItemActive = item ? item.is_active !== false : true;
        const statusText = asset.status || "Unknown";
        const normalizedStatus = statusText.trim().toLowerCase();
        const available = Number(item?.current_stock || 0) - Number(item?.reserved_stock || 0);

        let statusClass = "inventory-status-maintenance";
        if (normalizedStatus === "available" || normalizedStatus === "in stock") {
            statusClass = "inventory-status-available";
        } else if (normalizedStatus === "in use" || normalizedStatus === "rented") {
            statusClass = "inventory-status-in-use";
        } else if (normalizedStatus === "damaged" || normalizedStatus === "out of stock") {
            statusClass = "inventory-status-out-of-stock";
        }

        return `
            <tr class="${!isItemActive ? "row-inactive" : ""}">
                <td class="cell-id">
                    <div class="item-id-cell">
                        <span>#${escapeHTML(asset.item_id)}</span>
                        <button
                            type="button"
                            class="view-asset-btn view-item-btn"
                            data-id="${escapeHTML(asset.asset_id)}"
                            aria-label="View ${escapeHTML(asset.asset_code)}"
                            title="View Asset"
                        >
                            <svg aria-hidden="true"
                                width="15" height="15"
                                viewBox="0 0 24 24"
                                fill="none"
                                stroke="currentColor"
                                stroke-width="1.7"
                                stroke-linecap="round"
                                stroke-linejoin="round">
                                <path d="M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6Z"/>
                                <circle cx="12" cy="12" r="2.5"/>
                            </svg>
                        </button>
                    </div>
                </td>

                <td>
                    <div class="item-name-cell">
                        <span class="item-box-icon">
                            <svg aria-hidden="true"
                                width="14" height="14"
                                viewBox="0 0 24 24"
                                fill="none"
                                stroke="currentColor"
                                stroke-width="1.7"
                                stroke-linecap="round"
                                stroke-linejoin="round">
                                <path d="m3 7 9-4 9 4-9 4-9-4Z"/>
                                <path d="m3 7 9 4 9-4v10l-9 4-9-4V7ZM12 11v10"/>
                            </svg>
                        </span>
                        <span class="item-title">
                            ${escapeHTML(item ? item.item_name : "Unknown Item")}
                        </span>
                    </div>
                </td>

                <td class="cell-muted">
                    ${escapeHTML(asset.asset_code)}
                </td>

                <td class="cell-muted">
                    ${escapeHTML(asset.condition)}
                </td>

                <td>
                    <div class="inv-status-stack">
                        <span class="inventory-status ${statusClass}">
                            ${escapeHTML(statusText)}
                        </span>

                        ${renderItemShortageIndicator(item.item_id)}

                        ${item.reserved_stock > 0 ? `
                            <span class="inv-reservation-label">
                                ${available <= 0
                                    ? "Fully Reserved"
                                    : "Partially Reserved"}
                            </span>
                        ` : ""}
                    </div>
                </td>

                <td class="cell-view">
                    <div class="inventory-actions">
                        <button
                            type="button"
                            class="edit-asset-btn edit-item-btn"
                            data-id="${escapeHTML(asset.asset_id)}"
                            ${!isItemActive ? "disabled" : ""}
                            aria-label="Edit ${escapeHTML(asset.asset_code)}"
                            title="Edit Asset"
                        >
                            <svg aria-hidden="true"
                                width="15" height="15"
                                viewBox="0 0 24 24"
                                fill="none"
                                stroke="currentColor"
                                stroke-width="1.7"
                                stroke-linecap="round"
                                stroke-linejoin="round">
                                <path d="M12 20h9" />
                                <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4Z" />
                            </svg>
                        </button>

                        <button
                            type="button"
                            class="update-asset-status-btn toggle-item-status-btn is-active"
                            data-id="${escapeHTML(asset.asset_id)}"
                            ${!isItemActive ? "disabled" : ""}
                            title="Update Asset Status"
                        >
                            Update Status
                        </button>

                        <button
                            type="button"
                            class="toggle-item-status-btn ${isItemActive ? "is-active" : "is-inactive"}"
                            data-item-id="${escapeHTML(asset.item_id)}"
                            aria-label="${isItemActive ? "Deactivate" : "Activate"} ${escapeHTML(item ? item.item_name : asset.asset_code)}"
                            title="${isItemActive ? "Deactivate Item" : "Activate Item"}"
                        >
                            ${isItemActive ? "Deactivate" : "Activate"}
                        </button>
                    </div>
                </td>
            </tr>
        `;
    }).join("");
}

function openEquipmentAssetModal(assetId, mode) {
    if (mode !== "view" && !requireInventoryAdmin()) {
        return;
    }

    const asset = equipmentAssets.find(
        a => Number(a.asset_id) === Number(assetId)
    );

    if (!asset) {
        alert("Equipment asset not found.");
        return;
    }

    const item = inventoryItems.find(
        i => Number(i.item_id) === Number(asset.item_id)
    );

    if (!item) {
        alert("Inventory item not found.");
        return;
    }

    equipmentAssetMode = mode;

    document.getElementById("equipmentAssetId").value = asset.asset_id;
    document.getElementById("equipmentAssetItemName").value = item.item_name;
    document.getElementById("equipmentAssetCode").value = asset.asset_code;
    document.getElementById("equipmentAssetCondition").value = asset.condition;
    document.getElementById("equipmentAssetStatus").value = asset.status;

    const condition = document.getElementById("equipmentAssetCondition");
    const status = document.getElementById("equipmentAssetStatus");
    const saveButton = document.getElementById("saveEquipmentAssetBtn");
    const title = document.getElementById("equipmentAssetModalTitle");

    condition.disabled = mode === "view" || mode === "status";
    status.disabled = mode === "view";
    saveButton.hidden = mode === "view";

    if (mode === "view") {
        title.textContent = "Equipment Asset Details";
    } else if (mode === "status") {
        title.textContent = "Update Equipment Status";
    } else {
        title.textContent = "Edit Equipment Asset";
    }

    document.getElementById("equipmentAssetModal").classList.remove("hidden");
}

function viewEquipmentAsset(assetId) {
    openEquipmentAssetModal(assetId, "view");
}

function editEquipmentAsset(assetId) {
    openEquipmentAssetModal(assetId, "edit");
}

function updateEquipmentAssetStatus(assetId) {
    openEquipmentAssetModal(assetId, "status");
}


function renderCostumeTable(data) {
    const tableBody = document.getElementById("costumeTableBody");
    if (!tableBody) return;

    const itemIds = data.map(item => String(item.item_id));

    const filteredCostumes = costumeDetails.filter(costume =>
        itemIds.includes(String(costume.item_id))
    ).sort((a, b) => Number(a.item_id) - Number(b.item_id));

    const paginatedCostumes = paginateInventory(filteredCostumes);

    if (filteredCostumes.length === 0) {
        tableBody.innerHTML = `
            <tr>
                <td colspan="10" class="text-center">
                    No rental costume details found.
                </td>
            </tr>
        `;
        return;
    }

    tableBody.innerHTML = paginatedCostumes.map(costume => {
        const item = data.find(
            inventoryItem =>
                String(inventoryItem.item_id) === String(costume.item_id)
        );

        if (!item) return "";

        const available = item.current_stock - item.reserved_stock;
        const isLowOrOut = available <= item.minimum_stock;

        const status = getInventoryStockStatus(item);

        const statusClasses = {
            "In Stock": "inventory-status-available",
            "Low Stock": "inventory-status-low-stock",
            "Out of Stock": "inventory-status-out-of-stock",
            "Fully Reserved": "inventory-status-fully-reserved",
            "Inactive": "inventory-status-inactive"
        };

        const rowClasses = {
            "In Stock": "",
            "Low Stock": "row-low-stock",
            "Out of Stock": "row-out-of-stock",
            "Fully Reserved": "row-fully-reserved",
            "Inactive": "row-inactive"
        };

        const statusClass = statusClasses[status];
        const rowClass = rowClasses[status];

        return `
            <tr class="${rowClass}">
                <td class="cell-id">
                    <div class="item-id-cell">
                        <span>#${item.item_id}</span>
                        <button
                            type="button"
                            class="view-item-btn"
                            data-item-id="${item.item_id}"
                            aria-label="View ${escapeHTML(item.item_name)}"
                            title="View Item"
                        >
                            <svg aria-hidden="true"
                                width="15" height="15"
                                viewBox="0 0 24 24"
                                fill="none"
                                stroke="currentColor"
                                stroke-width="1.7"
                                stroke-linecap="round"
                                stroke-linejoin="round">
                                <path d="M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6Z"/>
                                <circle cx="12" cy="12" r="2.5"/>
                            </svg>
                        </button>
                    </div>
                </td>

                <td>
                    <div class="item-name-cell">
                        <span class="item-box-icon">
                            <svg aria-hidden="true"
                                width="14" height="14"
                                viewBox="0 0 24 24"
                                fill="none"
                                stroke="currentColor"
                                stroke-width="1.7"
                                stroke-linecap="round"
                                stroke-linejoin="round">
                                <path d="m3 7 9-4 9 4-9 4-9-4Z"/>
                                <path d="m3 7 9 4 9-4v10l-9 4-9-4V7ZM12 11v10"/>
                            </svg>
                        </span>
                        <span class="item-title">
                            ${escapeHTML(item.item_name)}
                        </span>
                    </div>
                </td>

                <td class="cell-muted">
                    ${escapeHTML(costume.size || "-")}
                </td>

                <td class="cell-muted">
                    ${escapeHTML(costume.color || "-")}
                </td>

                <td class="cell-qty text-center qty-normal">
                    ${Number(item.current_stock)}
                </td>

                <td class="text-center">
                    <span class="inv-reserved-qty ${item.reserved_stock > 0 ? "has-reservation" : "no-reservation"}">
                        ${Number(item.reserved_stock)}
                    </span>
                </td>

                <td class="cell-qty text-center ${isLowOrOut ? "qty-alert" : "qty-normal"}">
                    ${available}
                </td>

                <td class="cell-muted">
                    ₱${Number(costume.rental_price).toFixed(2)}
                </td>

                <td>
                    <div class="inv-status-stack">
                        <span class="inventory-status ${statusClass}">
                            ${status}
                        </span>

                        ${renderItemShortageIndicator(item.item_id)}

                        ${isPartiallyReserved(item) ? `
                            <span class="inv-reservation-label">
                                Partially Reserved
                            </span>
                        ` : ""}
                    </div>
                </td>

                <td class="cell-view">
                    <div class="inventory-actions">
                        <button
                            type="button"
                            class="adjust-stock-btn"
                            ${!item.is_active ? "disabled" : ""}
                            data-item-id="${item.item_id}"
                            aria-label="Adjust stock for ${escapeHTML(item.item_name)}"
                            title="Adjust Stock"
                        >
                            <svg aria-hidden="true"
                                width="15" height="15"
                                viewBox="0 0 24 24"
                                fill="none"
                                stroke="currentColor"
                                stroke-width="1.7"
                                stroke-linecap="round"
                                stroke-linejoin="round">
                                <path d="M12 5v14" />
                                <path d="M5 12h14" />
                            </svg>
                        </button>

                        <button
                            type="button"
                            class="edit-item-btn"
                            ${!item.is_active ? "disabled" : ""}
                            data-item-id="${item.item_id}"
                            aria-label="Edit ${escapeHTML(item.item_name)}"
                            title="Edit Item"
                        >
                            <svg aria-hidden="true"
                                width="15" height="15"
                                viewBox="0 0 24 24"
                                fill="none"
                                stroke="currentColor"
                                stroke-width="1.7"
                                stroke-linecap="round"
                                stroke-linejoin="round">
                                <path d="M12 20h9" />
                                <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4Z" />
                            </svg>
                        </button>

                        <button
                            type="button"
                            class="toggle-item-status-btn ${item.is_active ? "is-active" : "is-inactive"}"
                            data-item-id="${item.item_id}"
                            aria-label="${item.is_active ? "Deactivate" : "Activate"} ${escapeHTML(item.item_name)}"
                            title="${item.is_active ? "Deactivate Item" : "Activate Item"}"
                        >
                            ${item.is_active ? "Deactivate" : "Activate"}
                        </button>
                    </div>
                </td>
            </tr>
        `;
    }).join("");
}

function paginateInventory(data) {
    const paginationInfo = document.getElementById(
        "inventoryPaginationInfo"
    );

    const paginationButtons = document.getElementById(
        "inventoryPaginationButtons"
    );

    const totalItems = data.length;

    const totalPages = Math.max(
        1,
        Math.ceil(totalItems / inventoryItemsPerPage)
    );

    currentInventoryPage = Math.max(
        1,
        Math.min(currentInventoryPage, totalPages)
    );

    const startIndex =
        (currentInventoryPage - 1) * inventoryItemsPerPage;

    const endIndex = Math.min(
        startIndex + inventoryItemsPerPage,
        totalItems
    );

    if (paginationInfo) {
        paginationInfo.textContent =
            `Showing ${totalItems === 0 ? 0 : startIndex + 1}–${endIndex} of ${totalItems} inventory items`;
    }

    if (paginationButtons) {
        let buttonsHTML = `
            <button
                type="button"
                class="inv-page-btn"
                data-page="${currentInventoryPage - 1}"
                ${currentInventoryPage === 1 ? "disabled" : ""}
            >
                Previous
            </button>
        `;

        for (let page = 1; page <= totalPages; page++) {
            buttonsHTML += `
                <button
                    type="button"
                    class="inv-page-btn ${page === currentInventoryPage ? "active" : ""}"
                    data-page="${page}"
                >
                    ${page}
                </button>
            `;
        }

        buttonsHTML += `
            <button
                type="button"
                class="inv-page-btn"
                data-page="${currentInventoryPage + 1}"
                ${currentInventoryPage === totalPages ? "disabled" : ""}
            >
                Next
            </button>
        `;

        paginationButtons.innerHTML = buttonsHTML;
    }

    return data.slice(startIndex, endIndex);
}

function renderInventoryTable(data) {
    const tableBody = document.getElementById("inventoryTableBody");

    if (!tableBody) return;

    const paginationInfo = document.getElementById("inventoryPaginationInfo");
    const paginationButtons = document.getElementById("inventoryPaginationButtons");

    // Pagination calculations
    const totalItems = data ? data.length : 0;

    const totalPages = Math.max(
        1,
        Math.ceil(totalItems / inventoryItemsPerPage)
    );

    currentInventoryPage = Math.min(currentInventoryPage, totalPages);

    const startIndex = (currentInventoryPage - 1) * inventoryItemsPerPage;

    const endIndex = Math.min(
        startIndex + inventoryItemsPerPage,
        totalItems
    );

    const pageItems = data
        ? data.slice(startIndex, endIndex)
        : [];

    // Update pagination information
    if (paginationInfo) {
        const showingStart = totalItems === 0 ? 0 : startIndex + 1;

        paginationInfo.textContent =
            `Showing ${showingStart}-${endIndex} of ${totalItems} inventory items`;
    }

    // Generate pagination buttons
    if (paginationButtons) {
        let buttonsHTML = `
            <button
                type="button"
                class="inv-page-btn"
                data-page="${currentInventoryPage - 1}"
                ${currentInventoryPage === 1 ? "disabled" : ""}
            >
                Previous
            </button>
        `;

        for (let page = 1; page <= totalPages; page++) {
            buttonsHTML += `
                <button
                    type="button"
                    class="inv-page-btn ${page === currentInventoryPage ? "active" : ""}"
                    data-page="${page}"
                >
                    ${page}
                </button>
            `;
        }

        buttonsHTML += `
            <button
                type="button"
                class="inv-page-btn"
                data-page="${currentInventoryPage + 1}"
                ${currentInventoryPage === totalPages ? "disabled" : ""}
            >
                Next
            </button>
        `;

        paginationButtons.innerHTML = buttonsHTML;
    }

    // Empty inventory check
    if (!data || data.length === 0) {
        tableBody.innerHTML = `
            <tr>
                <td colspan="10" class="text-center">
                    No inventory items found.
                </td>
            </tr>
        `;
        return;
    }

    // Render current page only
    tableBody.innerHTML = pageItems.map(item => {
        const available = item.current_stock - item.reserved_stock;
        const isLowOrOut = available <= item.minimum_stock;

        const status = getInventoryStockStatus(item);

        const statusClasses = {
            "In Stock": "inventory-status-available",
            "Low Stock": "inventory-status-low-stock",
            "Out of Stock": "inventory-status-out-of-stock",
            "Fully Reserved": "inventory-status-fully-reserved",
            "Inactive": "inventory-status-inactive"
        };

        const rowClasses = {
            "In Stock": "",
            "Low Stock": "row-low-stock",
            "Out of Stock": "row-out-of-stock",
            "Fully Reserved": "row-fully-reserved",
            "Inactive": "row-inactive"
        };

        const statusClass = statusClasses[status];
        const rowClass = rowClasses[status];

        const category = item.item_categories?.category_name || "Uncategorized";

        return `
            <tr class="${rowClass}">
                <td class="cell-id">
                    <div class="item-id-cell">
                        <span>#${item.item_id}</span>
                        <button
                            type="button"
                            class="view-item-btn"
                            data-item-id="${item.item_id}"
                            aria-label="View ${escapeHTML(item.item_name)}"
                            title="View Item"
                        >
                            <svg aria-hidden="true"
                                width="15" height="15"
                                viewBox="0 0 24 24"
                                fill="none"
                                stroke="currentColor"
                                stroke-width="1.7"
                                stroke-linecap="round"
                                stroke-linejoin="round">
                                <path d="M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6Z"/>
                                <circle cx="12" cy="12" r="2.5"/>
                            </svg>
                        </button>
                    </div>
                </td>

                <td>
                    <div class="item-name-cell">
                        <span class="item-box-icon">
                            <svg aria-hidden="true"
                                width="14" height="14"
                                viewBox="0 0 24 24"
                                fill="none"
                                stroke="currentColor"
                                stroke-width="1.7"
                                stroke-linecap="round"
                                stroke-linejoin="round">
                                <path d="m3 7 9-4 9 4-9 4-9-4Z"/>
                                <path d="m3 7 9 4 9-4v10l-9 4-9-4V7ZM12 11v10"/>
                            </svg>
                        </span>
                        <span class="item-title">
                            ${escapeHTML(item.item_name)}
                        </span>
                    </div>
                </td>

                <td class="cell-muted">
                    ${escapeHTML(category)}
                </td>

                <td class="cell-qty text-center qty-normal">
                    ${Number(item.current_stock)}
                </td>

                <td class="text-center">
                    <span class="inv-reserved-qty ${item.reserved_stock > 0 ? "has-reservation" : "no-reservation"}">
                        ${Number(item.reserved_stock)}
                    </span>
                </td>

                <td class="cell-qty text-center ${isLowOrOut ? "qty-alert" : "qty-normal"}">
                    ${available}
                </td>

                <td class="cell-muted text-center">
                    ${item.minimum_stock}
                </td>

                <td class="cell-muted">
                    ${escapeHTML(item.unit)}
                </td>

                <td>
                    <div class="inv-status-stack">
                        <span class="inventory-status ${statusClass}">
                            ${status}
                        </span>

                        ${renderItemShortageIndicator(item.item_id)}

                        ${isPartiallyReserved(item) ? `
                            <span class="inv-reservation-label">
                                Partially Reserved
                            </span>
                        ` : ""}
                    </div>
                </td>

                <td class="cell-view">
                    <div class="inventory-actions">

                        <button
                            type="button"
                            class="adjust-stock-btn"
                            ${!item.is_active ? "disabled" : ""}
                            data-item-id="${item.item_id}"
                            aria-label="Adjust stock for ${escapeHTML(item.item_name)}"
                            title="Adjust Stock"
                        >
                            <svg aria-hidden="true"
                                width="15" height="15"
                                viewBox="0 0 24 24"
                                fill="none"
                                stroke="currentColor"
                                stroke-width="1.7"
                                stroke-linecap="round"
                                stroke-linejoin="round">
                                <path d="M12 5v14" />
                                <path d="M5 12h14" />
                            </svg>
                        </button>

                        <button
                            type="button"
                            class="edit-item-btn"
                            ${!item.is_active ? "disabled" : ""}
                            data-item-id="${item.item_id}"
                            aria-label="Edit ${escapeHTML(item.item_name)}"
                            title="Edit Item"
                        >
                            <svg aria-hidden="true"
                                width="15" height="15"
                                viewBox="0 0 24 24"
                                fill="none"
                                stroke="currentColor"
                                stroke-width="1.7"
                                stroke-linecap="round"
                                stroke-linejoin="round">
                                <path d="M12 20h9" />
                                <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4Z" />
                            </svg>
                        </button>

                        <button
                            type="button"
                            class="toggle-item-status-btn ${item.is_active ? "is-active" : "is-inactive"}"
                            data-item-id="${item.item_id}"
                            aria-label="${item.is_active ? "Deactivate" : "Activate"} ${escapeHTML(item.item_name)}"
                            title="${item.is_active ? "Deactivate Item" : "Activate Item"}"
                        >
                            ${item.is_active ? "Deactivate" : "Activate"}
                        </button>
                    </div>
                </td>
            </tr>
        `;
    }).join("");


}


/* ========================================
   VIEW INVENTORY ITEM DETAILS
======================================== */

async function openItemDetails(itemId) {
    const item = inventoryItems.find(
        item => Number(item.item_id) === itemId
    );

    if (!item) {
        alert("Inventory item not found.");
        return;
    }

    const available = item.current_stock - item.reserved_stock;

    const status = getInventoryStockStatus(item);

    const statusClasses = {
        "In Stock": "inventory-status-available",
        "Low Stock": "inventory-status-low-stock",
        "Out of Stock": "inventory-status-out-of-stock",
        "Fully Reserved": "inventory-status-fully-reserved",
        "Inactive": "inventory-status-inactive"
    };

    const statusClass = statusClasses[status];

    const setText = (id, value) => {
        const element = document.getElementById(id);
        if (element) element.textContent = value;
    };

    setText("drawerItemName", item.item_name);
    setText("drawerItemId", `ITEM-${item.item_id}`);
    setText("drawerAvailableStock", available);
    setText("drawerItemUnit", item.unit);
    setText("drawerItemCategory",
        item.item_categories?.category_name || "Uncategorized"
    );
    setText("drawerMinimumStock", `${item.minimum_stock} ${item.unit}`);
    setText("drawerUnitCost", `₱${Number(item.unit_cost).toFixed(2)}`);
    setText("drawerTotalStock", `${item.current_stock} ${item.unit}`);
    setText("drawerReservedStock", `${item.reserved_stock} ${item.unit}`);
    setText("drawerItemDescription", item.description || "No description provided.");

    // Display Rental Costume Specific Details
    const costumeSection = document.getElementById("drawerCostumeDetails");

    const isCostume =
        item.item_categories?.category_name === "Rental Costumes";

    const costume = costumeDetails.find(
        detail => Number(detail.item_id) === Number(item.item_id)
    );

    if (costumeSection) {
        costumeSection.hidden = !isCostume || !costume;
    }

    if (isCostume && costume) {
        setText("drawerCostumeSize", costume.size || "-");
        setText("drawerCostumeColor", costume.color || "-");
        setText(
            "drawerRentalPrice",
            `₱${Number(costume.rental_price || 0).toFixed(2)}`
        );
    }

    const statusElement = document.getElementById("drawerItemStatus");

    if (statusElement) {
        statusElement.textContent = status;
        statusElement.className = `inventory-status ${statusClass}`;
    }

    const drawer = document.getElementById("itemDetailsDrawer");

    if (drawer) {
        drawer.classList.remove("hidden");
    }

    loadItemReservations(item);
    renderDrawerShortages(item);
    await loadItemMovementHistory(itemId);
}

let reservationRequestVersion = 0;

async function loadItemReservations(item) {

    const requestVersion = ++reservationRequestVersion;

    const list = document.getElementById(
        "drawerReservationList"
    );

    const count = document.getElementById(
        "drawerReservationCount"
    );

    const percentage = document.getElementById(
        "drawerReservationPercentage"
    );

    const progress = document.getElementById(
        "drawerReservationProgress"
    );

    const summary = document.getElementById(
        "drawerReservationSummary"
    );

    const totalStock = Number(item.current_stock) || 0;

    const reservedStock = Number(item.reserved_stock) || 0;

    const reservedPercentage = totalStock > 0
        ? Math.round((reservedStock / totalStock) * 100)
        : 0;

    percentage.textContent = `${reservedPercentage}%`;

    progress.style.width =
        `${Math.min(100, Math.max(0, reservedPercentage))}%`;

    summary.textContent =
        `${reservedStock} of ${totalStock} ${item.unit} reserved`;

    count.textContent = "—";

    list.innerHTML = `
        <p class="inv-reservation-empty">
            Loading reservations...
        </p>
    `;

    if (reservedStock <= 0) {

        count.textContent = "0";

        list.innerHTML = `
            <div class="inv-reservation-empty">
                <strong>No active reservations</strong>
                <p>This item has no recorded reserved stock.</p>
            </div>
        `;

        return;
    }

    const { data, error } = await supabase
        .from("stock_reservations")
        .select(`
            reservation_id,
            reserved_quantity,
            reservation_status,
            reserved_at,

            requisition_items (
                requisition_item_id,
                requested_quantity,
                approved_quantity,
                shortage_quantity,

                requisitions (
                    requisition_id,
                    requisition_number,
                    status,

                    users (
                        department
                    )
                )
            )
        `)
        .eq("item_id", item.item_id)
        .eq("reservation_status", "Active")
        .order("reserved_at", {
            ascending: false
        });

    // Prevent an older request from overwriting
    // the currently selected item's reservations.

    if (requestVersion !== reservationRequestVersion) {
        return;
    }

    if (error) {

        console.error(
            "Error loading reservations:",
            error.message
        );

        list.innerHTML = `
            <div class="inv-reservation-empty">
                <strong>Unable to load reservations</strong>
                <p>Please refresh and try again.</p>
            </div>
        `;

        return;
    }

    const reservations = data || [];

    count.textContent = reservations.length;

    if (reservations.length === 0) {

        list.innerHTML = `
            <div class="inv-reservation-empty">
                <strong>Reservation details unavailable</strong>
                <p>
                    This item has reserved stock, but no
                    reservation records are visible to your account.
                </p>
            </div>
        `;

        return;
    }

    const visibleReserved = reservations.reduce(
        (sum, reservation) =>
            sum + Number(reservation.reserved_quantity),
        0
    );

    list.innerHTML = reservations.map(reservation => {

        const requisitionItem =
            reservation.requisition_items;

        const requisition =
            requisitionItem?.requisitions;

        const requisitionNumber =
            requisition?.requisition_number ||
            "Restricted Requisition";

        const department =
            requisition?.users?.department ||
            "Department unavailable";

        const reservedDate = new Date(
            reservation.reserved_at
        ).toLocaleDateString("en-PH", {
            month: "short",
            day: "numeric",
            year: "numeric"
        });

        const shortage =
            requisitionItem
                ? Number(requisitionItem.shortage_quantity)
                : null;

        return `
            <article class="inv-reservation-card">

                <div class="inv-reservation-card-top">

                    <div>

                        <p class="inv-reservation-number">
                            ${escapeHTML(requisitionNumber)}
                        </p>

                        <p class="inv-reservation-department">
                            ${escapeHTML(department)}
                        </p>

                    </div>

                    <span class="inv-reservation-active">
                        Active
                    </span>

                </div>

                <div class="inv-reservation-card-grid">

                    <div>
                        <span>Requested</span>
                        <strong>
                            ${requisitionItem
                                ? Number(requisitionItem.requested_quantity)
                                : "—"}
                        </strong>
                    </div>

                    <div>
                        <span>Reserved</span>
                        <strong class="inv-reservation-gold">
                            ${Number(reservation.reserved_quantity)}
                        </strong>
                    </div>

                    <div>
                        <span>Shortage</span>
                        <strong class="${shortage > 0
                            ? "inv-reservation-danger"
                            : ""}">
                            ${shortage === null ? "—" : shortage}
                        </strong>
                    </div>

                </div>

                <div class="inv-reservation-card-footer">

                    <span>
                        Reserved ${escapeHTML(reservedDate)}
                    </span>

                    <span>
                        ${escapeHTML(item.unit)}
                    </span>

                </div>

                ${shortage > 0 ? `
                    <div class="inv-reservation-warning">
                        Recorded shortage: ${shortage}
                        ${escapeHTML(item.unit)}
                    </div>
                ` : ""}

            </article>
        `;

    }).join("");

    if (visibleReserved < reservedStock) {

        const note = document.createElement("p");

        note.className = "inv-reservation-access-note";

        note.textContent =
            "Some reservation details may be restricted " +
            "to authorized users.";

        list.appendChild(note);

    } else if (visibleReserved > reservedStock) {

        const note = document.createElement("p");

        note.className = "inv-reservation-access-note";

        note.textContent =
            "Reservation totals differ from inventory stock. " +
            "Refresh or contact the administrator.";

        list.appendChild(note);
    }
}

async function loadInventoryShortages() {
    const requestVersion = ++shortageRequestVersion;

    shortageDataLoaded = false;
    inventoryShortages = [];

    const { data, error } = await supabase
        .from("requisition_items")
        .select(`
            requisition_item_id,
            item_id,
            requested_quantity,
            approved_quantity,
            available_quantity,
            shortage_quantity,

            items!inner (
                item_id,
                item_name,
                unit,
                current_stock,
                reserved_stock,
                is_active
            ),

            requisitions!inner (
                requisition_id,
                requisition_number,
                status,
                approval_date
            ),

            stock_reservations (
                reservation_id,
                reserved_quantity,
                reservation_status
            )
        `)
        .eq("requisitions.status", "Approved")
        .gt("shortage_quantity", 0)
        .order("requisition_item_id", {
            ascending: false
        });

    if (requestVersion !== shortageRequestVersion) {
        return;
    }

    if (error) {
        console.error(
            "Failed to load inventory shortages:",
            error
        );

        return;
    }

    inventoryShortages = (data || []).map(record => {
        const approved = Number(
            record.approved_quantity || 0
        );

        const shortage = Number(
            record.shortage_quantity || 0
        );

        const reservations =
            record.stock_reservations || [];

        const actualReserved = reservations
            .filter(reservation =>
                reservation.reservation_status === "Active"
            )
            .reduce((total, reservation) =>
                total + Number(
                    reservation.reserved_quantity || 0
                ),
                0
            );

        const expectedReserved = Math.max(
            approved - shortage,
            0
        );

        const needsVerification =
            approved <= 0 ||
            shortage > approved ||
            actualReserved !== expectedReserved ||
            !record.items?.is_active;

        return {
            requisitionItemId:
                record.requisition_item_id,

            requisitionId:
                record.requisitions?.requisition_id,

            requisitionNumber:
                record.requisitions?.requisition_number,

            approvalDate:
                record.requisitions?.approval_date,

            itemId:
                record.item_id,

            itemName:
                record.items?.item_name || "Unknown Item",

            unit:
                record.items?.unit || "units",

            currentStock:
                Number(record.items?.current_stock || 0),

            totalReservedStock:
                Number(record.items?.reserved_stock || 0),

            availableStock:
                Math.max(
                    Number(record.items?.current_stock || 0) -
                    Number(record.items?.reserved_stock || 0),
                    0
                ),

            requested:
                Number(record.requested_quantity || 0),

            approved,

            actualReserved,

            shortage,

            needsVerification,

            status: needsVerification
                ? "Needs Verification"
                : "Recorded Shortage"
        };
    });

    await loadShortagePurchaseAllocations(
        requestVersion
    );

    if (requestVersion !== shortageRequestVersion) {
        return;
    }

    shortageDataLoaded = true;
    applyInventoryFilters();




}

async function loadShortagePurchaseAllocations(
    requestVersion
) {
    const records = inventoryShortages;

    records.forEach(record => {
        record.allocatedQuantity = null;
        record.unallocatedQuantity = null;
        record.allocationStatus = "Unavailable";
    });

    const {
        data: canView,
        error: permissionError
    } = await supabase.rpc(
        "can_view_purchase_allocations"
    );

    if (requestVersion !== shortageRequestVersion) {
        return;
    }

    if (permissionError) {
        console.warn(
            "Allocation permission check failed:",
            permissionError
        );
        return;
    }

    if (canView !== true) {
        records.forEach(record => {
            record.allocationStatus = "Restricted";
        });

        return;
    }

    if (records.length === 0) {
        return;
    }

    const requisitionItemIds = records.map(
        record => record.requisitionItemId
    );

    const { data, error } = await supabase
        .from("purchase_order_requisition_items")
        .select(`
            requisition_item_id,
            quantity_allocated,
            allocation_status
        `)
        .in(
            "requisition_item_id",
            requisitionItemIds
        )
        .eq("allocation_status", "Active");

    if (requestVersion !== shortageRequestVersion) {
        return;
    }

    if (error) {
        console.error(
            "Failed to load purchase allocations:",
            error
        );
        return;
    }

    const allocationMap = new Map();

    (data || []).forEach(allocation => {
        const key = String(
            allocation.requisition_item_id
        );

        const quantity = Number(
            allocation.quantity_allocated || 0
        );

        allocationMap.set(
            key,
            (allocationMap.get(key) || 0) + quantity
        );
    });

    records.forEach(record => {
        const allocated = allocationMap.get(
            String(record.requisitionItemId)
        ) || 0;

        record.allocatedQuantity = allocated;

        record.unallocatedQuantity = Math.max(
            record.shortage - allocated,
            0
        );

        if (allocated > record.shortage) {
            record.allocationStatus =
                "Allocation Mismatch";

            record.needsVerification = true;
            record.status = "Needs Verification";

        } else if (allocated === record.shortage) {
            record.allocationStatus =
                "Fully Allocated";

        } else if (allocated > 0) {
            record.allocationStatus =
                "Partially Allocated";

        } else {
            record.allocationStatus =
                "Not Allocated";
        }
    });
}

function getItemShortages(itemId) {
    return inventoryShortages.filter(record =>
        String(record.itemId) === String(itemId)
    );
}

function getConsistentItemShortages(itemId) {
    return getItemShortages(itemId).filter(record =>
        !record.needsVerification
    );
}

function getItemShortageQuantity(itemId) {
    return getConsistentItemShortages(itemId)
        .reduce(
            (total, record) => total + record.shortage,
            0
        );
}

function renderItemShortageIndicator(itemId) {
    if (!shortageDataLoaded) {
        return "";
    }

    const records = getItemShortages(itemId);

    if (records.length === 0) {
        return "";
    }

    const consistentQuantity =
        getItemShortageQuantity(itemId);

    const verificationCount = records.filter(
        record => record.needsVerification
    ).length;

    return `
        <div class="inv-row-shortage-stack">

            ${consistentQuantity > 0 ? `
                <span class="inv-row-shortage">

                    <svg width="12"
                         height="12"
                         viewBox="0 0 24 24"
                         fill="none"
                         stroke="currentColor"
                         stroke-width="2"
                         stroke-linecap="round"
                         stroke-linejoin="round">

                        <path d="M10.3 3.9 2.1 18a2 2 0 0 0 1.7 3h16.4a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z"/>
                        <path d="M12 9v4"/>
                        <path d="M12 17h.01"/>

                    </svg>

                    Shortage: ${consistentQuantity.toLocaleString("en-PH")}

                </span>
            ` : ""}

            ${verificationCount > 0 ? `
                <span class="inv-row-verification"
                      title="${verificationCount} shortage record(s) requiring review">

                    <svg width="12"
                         height="12"
                         viewBox="0 0 24 24"
                         fill="none"
                         stroke="currentColor"
                         stroke-width="2"
                         stroke-linecap="round"
                         stroke-linejoin="round">

                        <circle cx="12" cy="12" r="9"/>
                        <path d="M12 8v4"/>
                        <path d="M12 16h.01"/>

                    </svg>

                    Needs Verification

                </span>
            ` : ""}

        </div>
    `;
}

function getShortageStats() {
    const consistentRecords = inventoryShortages.filter(
        record => !record.needsVerification
    );

    const verificationRecords = inventoryShortages.filter(
        record => record.needsVerification
    );

    return {
        totalRecords: inventoryShortages.length,

        affectedItems: new Set(
            inventoryShortages.map(record => record.itemId)
        ).size,

        affectedRequisitions: new Set(
            inventoryShortages.map(
                record => record.requisitionId
            )
        ).size,

        consistentRecords: consistentRecords.length,

        consistentItems: new Set(
            consistentRecords.map(record => record.itemId)
        ).size,

        verificationRecords: verificationRecords.length
    };
}

/* ========================================
   LOAD ITEM MOVEMENT HISTORY
======================================== */

let movementHistoryVersion = 0;

async function loadItemMovementHistory(itemId) {

    const requestVersion = ++movementHistoryVersion;

    const movementList = document.getElementById(
        "drawerMovementList"
    );

    if (!movementList) return;

    movementList.innerHTML = `
        <p class="inv-history-sub">
            Loading inventory history...
        </p>
    `;

    const { data, error } = await supabase
        .from("stock_movements")
        .select(`
            movement_type,
            quantity,
            reference_type,
            reference_id,
            movement_date,
            remarks
        `)
        .eq("item_id", itemId)
        .order("movement_date", {
            ascending: false
        })
        .limit(5);

    // Prevent previous item requests from
    // overwriting the currently selected item.

    if (requestVersion !== movementHistoryVersion) {
        return;
    }

    if (error) {
        console.error(
            "Error loading movement history:",
            error.message
        );

        movementList.innerHTML = `
            <p class="inv-history-sub">
                Unable to load inventory history.
            </p>
        `;

        return;
    }

    if (!data || data.length === 0) {

        movementList.innerHTML = `
            <p class="inv-history-sub">
                No visible inventory movements.
            </p>
        `;

        return;
    }

    const movementStyles = {

        "Stock In": {
            className: "incoming",
            icon: `
                <path d="M7 7v10h10"/>
                <path d="M17 7 7 17"/>
            `
        },

        "Stock Out": {
            className: "outgoing",
            icon: `
                <path d="M7 7h10v10"/>
                <path d="M7 17 17 7"/>
            `
        },

        "Reserved": {
            className: "reserved",
            icon: `
                <rect x="5" y="10"
                    width="14" height="11" rx="2"/>
                <path d="M8 10V7a4 4 0 0 1 8 0v3"/>
                <path d="M12 14v3"/>
            `
        },

        "Reservation Released": {
            className: "released",
            icon: `
                <rect x="5" y="10"
                    width="14" height="11" rx="2"/>
                <path d="M8 10V7a4 4 0 0 1 8 0"/>
                <path d="M12 14v3"/>
            `
        },

        "Returned": {
            className: "returned",
            icon: `
                <path d="M9 10 4 15l5 5"/>
                <path d="M4 15h11a5 5 0 0 0 0-10"/>
            `
        },

        "Damaged": {
            className: "damaged",
            icon: `
                <path d="M10.3 3.8 2.6 17a2 2 0 0 0
                    1.7 3h15.4a2 2 0 0 0
                    1.7-3L13.7 3.8a2 2 0 0 0-3.4 0Z"/>
                <path d="M12 9v4"/>
                <path d="M12 17h.01"/>
            `
        },

        "Adjustment": {
            className: "adjustment",
            icon: `
                <path d="M4 7h16M4 17h16"/>
                <circle cx="8" cy="7" r="2"
                    fill="currentColor"/>
                <circle cx="16" cy="17" r="2"
                    fill="currentColor"/>
            `
        }
    };

    movementList.innerHTML = data.map(movement => {

        const movementDate = new Date(
            movement.movement_date
        ).toLocaleString("en-PH", {
            dateStyle: "medium",
            timeStyle: "short"
        });

        const style =
            movementStyles[movement.movement_type] || {
                className: "adjustment",
                icon: `
                    <circle cx="12" cy="12" r="9"/>
                    <path d="M12 8v4l3 2"/>
                `
            };

        return `
            <div class="inv-movement-row">

                <span class="inv-move-badge ${style.className}"
                    title="${escapeHTML(movement.movement_type)}">

                    <svg
                        width="16"
                        height="16"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="1.8"
                        stroke-linecap="round"
                        stroke-linejoin="round"
                        aria-hidden="true">

                        ${style.icon}

                    </svg>

                </span>

                <div class="inv-move-info">

                    <div class="inv-move-top">

                        <p class="inv-move-type">
                            ${escapeHTML(movement.movement_type)}
                            · ${Number(movement.quantity)}
                        </p>

                        <p class="inv-move-date">
                            ${escapeHTML(movementDate)}
                        </p>

                    </div>

                    <p class="inv-move-reason">
                        ${escapeHTML(
                            movement.remarks ||
                            movement.reference_type ||
                            "Stock movement"
                        )}
                    </p>

                    <p class="inv-move-by">
                        Reference:
                        ${escapeHTML(
                            String(movement.reference_id ?? "N/A")
                        )}
                    </p>

                </div>

            </div>
        `;

    }).join("");
}

/* ========================================
   OPEN EDIT INVENTORY ITEM
======================================== */

function openEditItem(itemId) {
    if (!requireInventoryAdmin()) return;

    const item = inventoryItems.find(
        item => Number(item.item_id) === Number(itemId)
    );

    if (!item) {
        alert("Inventory item not found.");
        return;
    }

    document.getElementById("editItemId").value = item.item_id;
    document.getElementById("editItemName").value = item.item_name;
    document.getElementById("editItemCategory").value = item.category_id;
    document.getElementById("editItemUnit").value = item.unit;
    document.getElementById("editItemCost").value = item.unit_cost;
    document.getElementById("editItemMinimum").value = item.minimum_stock;
    document.getElementById("editItemDescription").value =
        item.description || "";

    document.getElementById("editItemModal").classList.remove("hidden");
}


/* ========================================
   OPEN ADJUST STOCK MODAL
======================================== */

function openAdjustStock(itemId) {
    if (!requireInventoryAdmin()) return;

    const item = inventoryItems.find(
        item => Number(item.item_id) === Number(itemId)
    );

    if (!item) {
        alert("Inventory item not found.");
        return;
    }

    document.getElementById("adjustStockItemId").value = item.item_id;

    document.getElementById("adjustStockItemName").textContent =
        `${item.item_name} · Item #${item.item_id}`;

    document.getElementById("adjustStockCurrent").textContent =
        `${item.current_stock} ${item.unit}`;

    document.getElementById("adjustStockQuantity").value = "";

    document.getElementById("adjustStockReason").value = "";

    document.getElementById("adjustmentType").value = "Incoming";

    const toggleButtons = document.querySelectorAll(
        ".inv-toggle-btn[data-adjustment-type]"
    );

    toggleButtons.forEach(button => {
        button.classList.toggle(
            "active",
            button.dataset.adjustmentType === "Incoming"
        );
    });

    document.getElementById("adjustStockModal").classList.remove("hidden");
}

/* ========================================
   SHORTAGE ALERTS NAVIGATION
======================================== */

function initializeShortageAlerts() {
    const shortageTab = document.getElementById(
        "inventoryShortageTab"
    );

    const shortagePanel = document.getElementById(
        "inventoryShortagePanel"
    );

    const normalPanel = document.getElementById(
        "inventoryNormalPanel"
    );

    const categoryTabs =
        document.querySelectorAll(".inv-tab");

    const searchInput = document.getElementById(
        "shortageSearchInput"
    );

    const statusFilter = document.getElementById(
        "shortageStatusFilter"
    );

    const refreshButton = document.getElementById(
        "refreshShortagesBtn"
    );

    const shortageList = document.getElementById(
        "inventoryShortageList"
    );

    if (!shortageTab || !shortagePanel || !normalPanel) {
        console.error("Shortage panel elements missing.");
        return;
    }

    shortageTab.addEventListener("click", () => {
        categoryTabs.forEach(tab => {
            tab.classList.remove("active");
        });

        shortageTab.classList.add("active");

        normalPanel.hidden = true;
        shortagePanel.hidden = false;

        renderShortageAlerts();
    });

    categoryTabs.forEach(tab => {
        tab.addEventListener("click", () => {
            shortageTab.classList.remove("active");

            shortagePanel.hidden = true;
            normalPanel.hidden = false;
        });
    });

    searchInput?.addEventListener(
        "input",
        renderShortageAlerts
    );

    statusFilter?.addEventListener(
        "change",
        renderShortageAlerts
    );

    refreshButton?.addEventListener(
        "click",
        async () => {
            refreshButton.disabled = true;
            refreshButton.textContent = "Refreshing...";

            try {
                const loading = loadInventoryShortages();

                renderShortageAlerts();

                await loading;
                renderShortageAlerts();

            } catch (error) {
                console.error(
                    "Shortage refresh failed:",
                    error
                );

                renderShortageAlerts();

            } finally {
                refreshButton.disabled = false;
                refreshButton.textContent = "Refresh";
            }
        }
    );

    shortageList?.addEventListener("click", event => {
        const button = event.target.closest(
            "[data-shortage-item-id]"
        );

        if (!button) return;

        const itemId = Number(
            button.dataset.shortageItemId
        );

        if (Number.isSafeInteger(itemId)) {
            openItemDetails(itemId);
        }
    });
}

/* ========================================
   RENDER SHORTAGE ALERTS
======================================== */

function renderShortageAlerts() {
    const list = document.getElementById(
        "inventoryShortageList"
    );

    const count = document.getElementById(
        "inventoryShortageCount"
    );

    if (!list || !count) return;

    const setStat = (id, value) => {
        const element = document.getElementById(id);

        if (element) {
            element.textContent = value;
        }
    };

    if (!shortageDataLoaded) {
        count.textContent = "—";

        setStat("shortageAffectedItems", "—");
        setStat("shortageConsistentRecords", "—");
        setStat("shortageAllocatedRecords", "—");
        setStat("shortageVerificationRecords", "—");

        list.innerHTML = `
            <div class="inv-shortage-empty">
                Shortage data is not available yet.
                Please wait or click Refresh.
            </div>
        `;

        return;
    }

    const stats = getShortageStats();

    const fullyAllocated = inventoryShortages.filter(
        record =>
            record.allocationStatus === "Fully Allocated"
    ).length;

    const allocationUnavailable =
        inventoryShortages.some(record =>
            record.allocatedQuantity == null
        );

    count.textContent = stats.totalRecords;

    setStat(
        "shortageAffectedItems",
        stats.affectedItems
    );

    setStat(
        "shortageConsistentRecords",
        stats.consistentRecords
    );

    setStat(
        "shortageAllocatedRecords",
        allocationUnavailable ? "N/A" : fullyAllocated
    );

    setStat(
        "shortageVerificationRecords",
        stats.verificationRecords
    );

    const search = (
        document.getElementById(
            "shortageSearchInput"
        )?.value || ""
    ).trim().toLowerCase();

    const selectedStatus =
        document.getElementById(
            "shortageStatusFilter"
        )?.value || "";

    const filteredRecords = inventoryShortages.filter(
        record => {
            const matchesSearch =
                record.itemName.toLowerCase()
                    .includes(search) ||

                String(record.requisitionNumber || "")
                    .toLowerCase()
                    .includes(search) ||

                String(record.itemId).includes(search);

            let matchesStatus = true;

            if (selectedStatus === "consistent") {
                matchesStatus =
                    !record.needsVerification;

            } else if (
                selectedStatus === "verification"
            ) {
                matchesStatus =
                    record.needsVerification;

            } else if (selectedStatus) {
                matchesStatus =
                    record.allocationStatus ===
                    selectedStatus;
            }

            return matchesSearch && matchesStatus;
        }
    );

    filteredRecords.sort(
        (a, b) =>
            Number(a.needsVerification) -
            Number(b.needsVerification)
    );

    if (filteredRecords.length === 0) {
        list.innerHTML = `
            <div class="inv-shortage-empty">
                No matching shortage records found.
            </div>
        `;

        return;
    }

    const formatQuantity = value =>
        Number(value || 0).toLocaleString("en-PH");

    list.innerHTML = filteredRecords.map(record => {
        const statusClass = record.needsVerification
            ? "verification"
            : "recorded";

        const allocationClass =
            record.allocationStatus === "Fully Allocated"
                ? "allocated"
                : "verification";

        const allocatedText =
            record.allocatedQuantity == null
                ? "N/A"
                : formatQuantity(
                    record.allocatedQuantity
                );

        const unallocatedText =
            record.unallocatedQuantity == null
                ? "N/A"
                : formatQuantity(
                    record.unallocatedQuantity
                );

        return `
            <article class="inv-shortage-card">

                <div class="inv-shortage-card-header">

                    <div>
                        <p class="inv-shortage-item-name">
                            ${escapeHTML(record.itemName)}
                        </p>

                        <p class="inv-shortage-reference">
                            ${escapeHTML(
                                record.requisitionNumber ||
                                "Unknown Requisition"
                            )}
                        </p>
                    </div>

                    <span class="inv-shortage-badge
                                 ${statusClass}">

                        ${escapeHTML(record.status)}

                    </span>

                </div>

                <div class="inv-shortage-card-grid">

                    <div>
                        <span>Approved</span>

                        <strong>
                            ${formatQuantity(record.approved)}
                        </strong>
                    </div>

                    <div>
                        <span>Reserved</span>

                        <strong class="shortage-gold">
                            ${formatQuantity(
                                record.actualReserved
                            )}
                        </strong>
                    </div>

                    <div>
                        <span>Recorded Shortage</span>

                        <strong class="shortage-danger">
                            ${formatQuantity(record.shortage)}
                        </strong>
                    </div>

                </div>

                <div class="inv-shortage-allocation">

                    <span>
                        Allocated: ${allocatedText}
                    </span>

                    <span>
                        Unallocated: ${unallocatedText}
                    </span>

                </div>

                <div class="inv-shortage-card-footer">

                    <span class="inv-shortage-badge
                                 ${allocationClass}">

                        ${escapeHTML(
                            record.allocationStatus ||
                            "Unavailable"
                        )}

                    </span>

                    <button
                        type="button"
                        class="inv-shortage-view-btn"
                        data-shortage-item-id="${escapeHTML(
                            String(record.itemId)
                        )}">

                        View Item →

                    </button>

                </div>

            </article>
        `;
    }).join("");
}


/* ========================================
   ITEM DRAWER SHORTAGE DETAILS
======================================== */

function renderDrawerShortages(item) {

    const reservationList = document.getElementById(
        "drawerReservationList"
    );

    if (!reservationList) return;

    const reservationSection = reservationList.closest(
        ".inv-reservation-section"
    );

    if (!reservationSection) return;

    let section = document.getElementById(
        "drawerShortageSection"
    );

    if (!section) {

        section = document.createElement("section");

        section.id = "drawerShortageSection";
        section.className = "inv-drawer-shortage-section";

        reservationSection.insertAdjacentElement(
            "afterend",
            section
        );
    }

    section.dataset.itemId = String(item.item_id);

    const heading = `
        <div class="inv-drawer-shortage-heading">
            <h3>Requisition Shortages</h3>
            <p>Recorded shortages for this inventory item.</p>
        </div>
    `;

    if (!shortageDataLoaded) {

        section.innerHTML = heading + `
            <div class="inv-drawer-shortage-empty">
                Shortage information is currently unavailable.
            </div>
        `;

        return;
    }

    const records = getItemShortages(item.item_id);

    if (!records.length) {

        section.innerHTML = heading + `
            <div class="inv-drawer-shortage-empty">
                No visible recorded shortages for this item.
            </div>
        `;

        return;
    }

    const consistentQuantity =
        getItemShortageQuantity(item.item_id);

    const verificationCount = records.filter(
        record => record.needsVerification
    ).length;

    const formatQuantity = value => {

        if (value === null || value === undefined) {
            return "N/A";
        }

        return Number(value).toLocaleString("en-PH");
    };

    section.innerHTML = heading + `

        <div class="inv-drawer-shortage-summary">

            <div>
                <span>Visible Records</span>
                <strong>${records.length}</strong>
            </div>

            <div>
                <span>Consistent Shortage</span>
                <strong class="drawer-shortage-red">
                    ${formatQuantity(consistentQuantity)}
                </strong>
            </div>

            <div>
                <span>Needs Verification</span>
                <strong class="drawer-shortage-gold">
                    ${verificationCount}
                </strong>
            </div>

        </div>

        <div class="inv-drawer-shortage-list">

            ${records.map(record => `

                <article class="inv-drawer-shortage-card">

                    <div class="inv-drawer-shortage-top">

                        <strong>
                            ${escapeHTML(
                                record.requisitionNumber ||
                                "Restricted Requisition"
                            )}
                        </strong>

                        <span class="inv-drawer-shortage-badge
                            ${record.needsVerification
                                ? "verification"
                                : "recorded"}">

                            ${record.needsVerification
                                ? "Needs Verification"
                                : "Recorded Shortage"}

                        </span>

                    </div>

                    <div class="inv-drawer-shortage-quantities">

                        <div>
                            <span>Approved</span>
                            <strong>
                                ${formatQuantity(record.approved)}
                            </strong>
                        </div>

                        <div>
                            <span>Reserved</span>
                            <strong class="drawer-shortage-gold">
                                ${formatQuantity(record.actualReserved)}
                            </strong>
                        </div>

                        <div>
                            <span>Shortage</span>
                            <strong class="drawer-shortage-red">
                                ${formatQuantity(record.shortage)}
                            </strong>
                        </div>

                    </div>

                    <div class="inv-drawer-shortage-allocation">

                        <span>
                            Allocated:
                            ${formatQuantity(record.allocatedQuantity)}
                        </span>

                        <span>
                            Unallocated:
                            ${formatQuantity(record.unallocatedQuantity)}
                        </span>

                    </div>

                    <div class="inv-drawer-shortage-footer">

                        <span>
                            ${escapeHTML(
                                record.allocationStatus ||
                                "Unavailable"
                            )}
                        </span>

                    </div>

                </article>

            `).join("")}

        </div>

        <p class="inv-drawer-shortage-note">
            Quantities reflect recorded requisition shortages.
            Purchase allocations do not confirm stock receipt.
            Some records may be restricted by your permissions.
        </p>

    `;
}


/* ========================================
   PHASE 5.1 - AUTOMATIC INVENTORY REFRESH
======================================== */

let inventoryAutoRefreshRunning = false;
let inventoryAutoRefreshTimer = null;
let inventoryLastAutoRefresh = 0;

function isInventoryInteractionActive() {

    if (document.visibilityState !== "visible") {
        return true;
    }

    const activeElement = document.activeElement;

    if (
        activeElement &&
        activeElement.matches(
            "input, textarea, select, [contenteditable='true']"
        )
    ) {
        return true;
    }

    // Avoid interrupting open drawers and modals.
    const overlays = document.querySelectorAll(
        '[id*="Modal"], [id*="Drawer"], ' +
        '[role="dialog"], .modal-overlay, .drawer-overlay'
    );

    for (const overlay of overlays) {

        if (
            overlay.hidden ||
            overlay.classList.contains("hidden") ||
            overlay.getAttribute("aria-hidden") === "true"
        ) {
            continue;
        }

        const style = window.getComputedStyle(overlay);
        const rect = overlay.getBoundingClientRect();

        if (
            style.display !== "none" &&
            style.visibility !== "hidden" &&
            Number(style.opacity) !== 0 &&
            rect.width > 0 &&
            rect.height > 0 &&
            rect.right > 0 &&
            rect.left < window.innerWidth &&
            rect.bottom > 0 &&
            rect.top < window.innerHeight
        ) {
            return true;
        }
    }

    const refreshButton = document.getElementById(
        "refreshShortagesBtn"
    );

    return Boolean(refreshButton?.disabled);
}

async function refreshInventoryAutomatically() {

    if (
        inventoryAutoRefreshRunning ||
        isInventoryInteractionActive()
    ) {
        return;
    }

    if (Date.now() - inventoryLastAutoRefresh < 5000) {
        return;
    }

    inventoryAutoRefreshRunning = true;
    inventoryLastAutoRefresh = Date.now();

    try {

        await loadInventory();

        await loadInventoryStats();

        await loadInventoryShortages();

        renderShortageAlerts();

        if (!shortageDataLoaded) {
            console.warn(
                "Inventory refresh incomplete: shortage data unavailable."
            );
        }

        document.dispatchEvent(
            new CustomEvent("pitake:inventory-refreshed")
        );



    } catch (error) {

        console.warn(
            "Inventory automatic refresh failed:",
            error
        );

    } finally {

        inventoryAutoRefreshRunning = false;
    }
}

function initializeInventoryAutoRefresh() {

    if (inventoryAutoRefreshTimer !== null) {
        return;
    }

    inventoryLastAutoRefresh = Date.now();

    inventoryAutoRefreshTimer = window.setInterval(
        refreshInventoryAutomatically,
        30000
    );

    document.addEventListener(
        "visibilitychange",
        () => {

            if (document.visibilityState === "visible") {
                refreshInventoryAutomatically();
            }
        }
    );

    window.addEventListener(
        "focus",
        refreshInventoryAutomatically
    );

    console.info(
        "Inventory auto-refresh enabled."
    );
}

if (document.readyState === "loading") {

    document.addEventListener(
        "DOMContentLoaded",
        initializeInventoryAutoRefresh,
        { once: true }
    );

} else {

    initializeInventoryAutoRefresh();
}

/* PHASE 5.3 - CLEANUP */

// ========================================
// NON-ADMIN INVENTORY ACTION LAYOUT V2
// ========================================

function syncReadOnlyInventoryActions() {
    if (!document.body.classList.contains("inventory-read-only")) {
        return;
    }

    const tableBodies = [
        "inventoryTableBody",
        "equipmentTableBody",
        "costumeTableBody"
    ];

    tableBodies.forEach(id => {
        const tbody = document.getElementById(id);

        if (!tbody) return;

        tbody.querySelectorAll("tr").forEach(row => {
            const viewButton = row.querySelector(
                ".item-id-cell .view-item-btn"
            );

            const actionCell = row.querySelector(".cell-view");

            if (viewButton && actionCell) {
                actionCell.appendChild(viewButton);
            }
        });
    });
}

function initializeReadOnlyInventoryLayout() {
    const page = document.getElementById("inventoryPage");

    if (!page) return;

    const observer = new MutationObserver(() => {
        syncReadOnlyInventoryActions();
    });

    observer.observe(page, {
        childList: true,
        subtree: true
    });

    observer.observe(document.body, {
        attributes: true,
        attributeFilter: ["class"]
    });

    syncReadOnlyInventoryActions();
}

if (document.readyState === "loading") {
    document.addEventListener(
        "DOMContentLoaded",
        initializeReadOnlyInventoryLayout
    );
} else {
    initializeReadOnlyInventoryLayout();
}


// PITAKE RESTOCK FORM V1

import {
    getCurrentProfile as getRestockProfile,
    hasPermission as hasRestockPermission
} from "./permissions.js";

let restockCurrentProfile = null;

document.addEventListener("DOMContentLoaded", async () => {

    const get = id => document.getElementById(id);

    const openBtn = get("openRestockRequestBtn");
    const modal = get("restockRequestModal");
    const form = get("restockRequestForm");
    const itemSelect = get("restockItemSelect");
    const submitBtn = get("submitRestockRequestBtn");
    const feedback = get("restockRequestFeedback");

    if (!openBtn || !modal || !form) return;

    let restockItems = [];
    let submitting = false;
    let opening = false;

    try {
        restockCurrentProfile = await getRestockProfile();
    } catch (error) {
        console.error("Restock profile error:", error);
        return;
    }

    function canRequestRestock() {
        return hasRestockPermission(
            restockCurrentProfile,
            "inventory.restock.create"
        );
    }

    if (!canRequestRestock()) return;

    openBtn.hidden = false;

    function showFeedback(message) {
        feedback.textContent = message;
        feedback.hidden = false;
    }

    function clearFeedback() {
        feedback.textContent = "";
        feedback.hidden = true;
    }

    function updateStockPreview() {
        const item = restockItems.find(
            entry => String(entry.item_id) === itemSelect.value
        );

        const current = Number(item?.current_stock || 0);
        const reserved = Number(item?.reserved_stock || 0);
        const minimum = Number(item?.minimum_stock || 0);

        get("restockCurrentStock").textContent = current;
        get("restockReservedStock").textContent = reserved;
        get("restockAvailableStock").textContent = current - reserved;
        get("restockMinimumStock").textContent = minimum;
    }

    async function loadRestockItems() {
        const { data, error } = await supabase
            .from("items")
            .select(`
                item_id,
                item_name,
                unit,
                current_stock,
                reserved_stock,
                minimum_stock
            `)
            .eq("is_active", true)
            .order("item_name");

        if (error) throw error;

        restockItems = data || [];

        itemSelect.replaceChildren(
            new Option("Select inventory item", "")
        );

        restockItems.forEach(item => {
            itemSelect.add(
                new Option(
                    `${item.item_name} (${item.unit})`,
                    String(item.item_id)
                )
            );
        });
    }

    async function openRestockModal() {
        if (!canRequestRestock() || opening || submitting) return;

        opening = true;
        openBtn.disabled = true;

        try {
            form.reset();
            clearFeedback();

            await loadRestockItems();

            updateStockPreview();

            modal.classList.remove("hidden");
            itemSelect.focus();

        } catch (error) {
            alert("Unable to load inventory: " + error.message);
        } finally {
            opening = false;
            openBtn.disabled = false;
        }
    }

    function closeRestockModal() {
        if (submitting) return;

        modal.classList.add("hidden");
        form.reset();
        clearFeedback();
        updateStockPreview();
        openBtn.focus();
    }

    openBtn.addEventListener("click", openRestockModal);

    get("closeRestockRequestBtn")
        .addEventListener("click", closeRestockModal);

    get("cancelRestockRequestBtn")
        .addEventListener("click", closeRestockModal);

    itemSelect.addEventListener("change", () => {
        updateStockPreview();
        clearFeedback();
    });

    modal.addEventListener("click", event => {
        if (event.target === modal) {
            closeRestockModal();
        }
    });

    document.addEventListener("keydown", event => {
        if (event.key === "Escape" &&
            !modal.classList.contains("hidden")) {
            closeRestockModal();
        }
    });

    form.addEventListener("submit", async event => {

        event.preventDefault();

        if (!canRequestRestock() || submitting) return;

        clearFeedback();

        const itemId = Number(itemSelect.value);

        const quantity = Number(
            get("restockRequestedQuantity").value
        );

        const reason =
            get("restockRequestReason").value.trim();

        const remarks =
            get("restockRequestRemarks").value.trim();

        if (
            !Number.isSafeInteger(itemId) ||
            itemId <= 0 ||
            !Number.isInteger(quantity) ||
            quantity <= 0 ||
            quantity > 2147483647 ||
            !reason ||
            reason.length > 500 ||
            remarks.length > 1000
        ) {
            showFeedback("Please complete all required fields correctly.");
            return;
        }

        submitting = true;
        submitBtn.disabled = true;
        submitBtn.textContent = "Submitting...";

        let result = null;

        try {
            const { data, error } = await supabase.rpc(
                "create_inventory_restock_request",
                {
                    p_item_id: itemId,
                    p_quantity: quantity,
                    p_reason: reason,
                    p_remarks: remarks || null
                }
            );

            if (error) throw error;

            if (!data?.success) {
                throw new Error("Request could not be created.");
            }

            result = data;

        } catch (error) {
            console.error("Restock submission error:", error);
            showFeedback(error.message || "Unable to submit request.");

        } finally {
            submitting = false;
            submitBtn.disabled = false;
            submitBtn.textContent = "Submit Request";
        }

        if (result) {
            closeRestockModal();

            alert(
                "Restock request submitted successfully!\n" +
                "Request Number: " + result.restock_request_number
            );

            document.dispatchEvent(
                new CustomEvent("inventory-restock-updated")
            );
        }
    });
});

// PITAKE RESTOCK HISTORY V1

document.addEventListener("DOMContentLoaded", async () => {

    const get = id => document.getElementById(id);

    const tab = get("inventoryRestockTab");
    const panel = get("inventoryRestockPanel");
    const normalPanel = get("inventoryNormalPanel");
    const shortagePanel = get("inventoryShortagePanel");
    const shortageTab = get("inventoryShortageTab");
    const dialog = get("restockHistoryDialog");
    const cancelForm = get("restockCancellationForm");
    const feedback = get("restockHistoryFeedback");

    if (!tab || !panel || !normalPanel ||
        !shortagePanel || !shortageTab || !dialog) {
        console.error("Restock history elements missing.");
        return;
    }

    let profile;

    try {
        profile = await getRestockProfile();
    } catch (error) {
        console.error("Restock history profile error:", error);
        return;
    }

    if (!hasRestockPermission(
        profile,
        "inventory.restock.view"
    )) return;

    let requests = [];
    let selectedRequest = null;
    let currentPage = 1;
    let loading = false;
    let reloadRequested = false;
    let cancelling = false;
    let loaded = false;

    const pageSize = 10;

    const categoryTabs =
        document.querySelectorAll(".inv-tab");

    const openStatuses = [
        "Pending",
        "Processing",
        "Ordered",
        "Partially Received"
    ];

    const progressStatuses = [
        "Processing",
        "Ordered",
        "Partially Received"
    ];

    function canCancel(request) {

        if (!hasRestockPermission(
            profile,
            "inventory.restock.cancel"
        )) return false;

        const authorized =
            profile.role === "Admin" ||
            (
                profile.role === "Head Manager" &&
                profile.department === "Financial"
            ) ||
            request.requested_by === profile.id;

        return authorized &&
            request.request_status === "Pending" &&
            request.received === 0 &&
            request.committed === 0;
    }

    function formatDate(value) {
        if (!value) return "-";

        return new Date(value).toLocaleDateString(
            "en-PH",
            {
                year: "numeric",
                month: "short",
                day: "numeric",
                timeZone: "Asia/Manila"
            }
        );
    }

    // Retrieve all pages rather than silently
    // stopping at the Supabase row limit.

    async function fetchAll(buildQuery) {

        const rows = [];
        const batchSize = 500;

        for (let offset = 0; ; offset += batchSize) {

            const { data, error } = await buildQuery()
                .range(offset, offset + batchSize - 1);

            if (error) throw error;

            rows.push(...(data || []));

            if (!data || data.length < batchSize) break;
        }

        return rows;
    }

    async function loadRequests() {

        if (loading) {
            reloadRequested = true;
            return;
        }

        loading = true;

        const refreshBtn = get("refreshRestockHistoryBtn");

        refreshBtn.disabled = true;
        refreshBtn.textContent = "Refreshing...";
        feedback.textContent = "";

        try {

            const [requestRows, allocationRows] =
                await Promise.all([

                    fetchAll(() => supabase
                        .from("inventory_restock_requests")
                        .select(`
                            restock_request_id,
                            restock_request_number,
                            item_id,
                            requested_by,
                            requested_quantity,
                            reason,
                            remarks,
                            request_status,
                            requested_at,
                            completed_at,
                            current_stock_snapshot,
                            reserved_stock_snapshot,
                            minimum_stock_snapshot,
                            items(item_name,unit)
                        `)
                        .order("restock_request_id", {
                            ascending: false
                        })
                    ),

                    fetchAll(() => supabase
                        .from("inventory_restock_purchase_items")
                        .select(`
                            restock_allocation_id,
                            restock_request_id,
                            quantity_allocated,
                            quantity_fulfilled,
                            allocation_status,
                            purchase_order_items(
                                purchase_orders(
                                    po_number,
                                    approval_status,
                                    purchase_status
                                )
                            )
                        `)
                        .order("restock_allocation_id")
                    )
                ]);

            const grouped = new Map();

            for (const allocation of allocationRows) {

                const key = String(
                    allocation.restock_request_id
                );

                if (!grouped.has(key)) {
                    grouped.set(key, []);
                }

                grouped.get(key).push(allocation);
            }

            requests = requestRows.map(request => {

                const allocations = grouped.get(
                    String(request.restock_request_id)
                ) || [];

                let received = 0;
                let committed = 0;

                for (const allocation of allocations) {

                    const fulfilled = Number(
                        allocation.quantity_fulfilled
                    );

                    const po = allocation
                        .purchase_order_items
                        ?.purchase_orders;

                    if (!po) {
                        throw new Error(
                            "Linked purchase order data is unavailable."
                        );
                    }

                    received += fulfilled;

                    const active =
                        allocation.allocation_status === "Active" &&
                        po.approval_status !== "Rejected" &&
                        po.purchase_status !== "Cancelled";

                    committed += active
                        ? Number(allocation.quantity_allocated)
                        : fulfilled;
                }

                return {
                    ...request,
                    received,
                    committed,
                    remaining: Math.max(
                        0,
                        Number(request.requested_quantity) - received
                    ),
                    allocations
                };
            });

            loaded = true;
            renderRequests();

        } catch (error) {

            console.error("Restock history error:", error);

            loaded = false;

            feedback.textContent =
                "Unable to load restock requests: " +
                error.message;

            get("restockHistoryBody").innerHTML = `
                <tr>
                    <td colspan="9">
                        Request data unavailable.
                        Please click Refresh.
                    </td>
                </tr>
            `;

            [
                "inventoryRestockCount",
                "restockTotalCount",
                "restockPendingCount",
                "restockProcessingCount",
                "restockCompletedCount"
            ].forEach(id => {
                get(id).textContent = "-";
            });

            get("restockHistoryPrev").disabled = true;
            get("restockHistoryNext").disabled = true;

        } finally {

            loading = false;
            refreshBtn.disabled = false;
            refreshBtn.textContent = "Refresh";

            if (reloadRequested) {
                reloadRequested = false;
                void loadRequests();
            }
        }
    }

    function renderRequests() {

        if (!loaded) return;

        const search = get("restockHistorySearch")
            .value.trim().toLowerCase();

        const status =
            get("restockHistoryStatus").value;

        get("inventoryRestockCount").textContent =
            requests.filter(r =>
                openStatuses.includes(r.request_status)
            ).length;

        get("restockTotalCount").textContent =
            requests.length;

        get("restockPendingCount").textContent =
            requests.filter(r =>
                r.request_status === "Pending"
            ).length;

        get("restockProcessingCount").textContent =
            requests.filter(r =>
                progressStatuses.includes(r.request_status)
            ).length;

        get("restockCompletedCount").textContent =
            requests.filter(r =>
                r.request_status === "Completed"
            ).length;

        const filtered = requests.filter(request => {

            const text = [
                request.restock_request_number,
                request.items?.item_name,
                request.reason
            ].join(" ").toLowerCase();

            return text.includes(search) &&
                (!status || request.request_status === status);
        });

        const pages = Math.max(
            1,
            Math.ceil(filtered.length / pageSize)
        );

        currentPage = Math.max(
            1,
            Math.min(currentPage, pages)
        );

        const start = (currentPage - 1) * pageSize;

        const visible = filtered.slice(
            start,
            start + pageSize
        );

        get("restockHistoryPageInfo").textContent =
            `Page ${currentPage} of ${pages} - ` +
            `${filtered.length} requests`;

        get("restockHistoryPrev").disabled =
            currentPage <= 1;

        get("restockHistoryNext").disabled =
            currentPage >= pages;

        get("restockHistoryBody").innerHTML =
            visible.length === 0
                ? `<tr>
                    <td colspan="9">
                        No restock requests found.
                    </td>
                   </tr>`
                : visible.map(request => `

                    <tr>
                        <td>
                            <strong>
                                ${escapeHTML(
                                    request.restock_request_number
                                )}
                            </strong>
                        </td>

                        <td>
                            ${escapeHTML(
                                request.items?.item_name ||
                                "Item #" + request.item_id
                            )}
                        </td>

                        <td>
                            ${escapeHTML(
                                formatDate(request.requested_at)
                            )}
                        </td>

                        <td>${Number(request.requested_quantity)}</td>
                        <td>${request.committed}</td>
                        <td>${request.received}</td>
                        <td>${request.remaining}</td>

                        <td>
                            <span class="restock-status"
                                  data-status="${escapeHTML(
                                      request.request_status
                                  )}">
                                ${escapeHTML(
                                    request.request_status
                                )}
                            </span>
                        </td>

                        <td>
                            <button type="button"
                                    class="restock-view-btn"
                                    data-restock-id="${escapeHTML(
                                        request.restock_request_id
                                    )}">
                                View Details
                            </button>
                        </td>
                    </tr>

                `).join("");
    }

    function openDetails(request) {

        selectedRequest = request;

        const purchaseNumbers = [
            ...new Set(
                request.allocations.map(a =>
                    a.purchase_order_items
                        ?.purchase_orders?.po_number
                ).filter(Boolean)
            )
        ].join(", ");

        const fields = [
            ["Request Number", request.restock_request_number],
            ["Inventory Item", request.items?.item_name],
            ["Status", request.request_status],
            ["Requested Quantity", request.requested_quantity],
            ["Committed Quantity", request.committed],
            ["Received Quantity", request.received],
            ["Remaining to Receive", request.remaining],
            [
                "Available Stock at Request",
                Number(request.current_stock_snapshot) -
                Number(request.reserved_stock_snapshot)
            ],
            ["Minimum Stock at Request", request.minimum_stock_snapshot],
            ["Linked Purchase Orders", purchaseNumbers || "None"],
            ["Reason", request.reason],
            ["Remarks", request.remarks || "None"],
            ["Requested Date", formatDate(request.requested_at)],
            ["Completed Date", formatDate(request.completed_at)]
        ];

        get("restockHistoryDetails").innerHTML =
            fields.map(([label, value]) => `
                <div class="restock-detail-row">
                    <span>${escapeHTML(label)}</span>
                    <strong>${escapeHTML(value ?? "-")}</strong>
                </div>
            `).join("");

        cancelForm.reset();
        cancelForm.hidden = !canCancel(request);

        get("restockCancellationFeedback").textContent = "";

        if (!dialog.open) {
            dialog.showModal();
        }
    }

    // Independent tab navigation.

    tab.addEventListener("click", () => {

        categoryTabs.forEach(t =>
            t.classList.remove("active")
        );

        shortageTab.classList.remove("active");
        tab.classList.add("active");

        normalPanel.hidden = true;
        shortagePanel.hidden = true;
        panel.hidden = false;

        void loadRequests();
    });

    categoryTabs.forEach(t => {
        t.addEventListener("click", () => {
            tab.classList.remove("active");
            panel.hidden = true;
        });
    });

    shortageTab.addEventListener("click", () => {
        tab.classList.remove("active");
        panel.hidden = true;
    });

    get("refreshRestockHistoryBtn")
        .addEventListener("click", loadRequests);

    get("restockHistorySearch")
        .addEventListener("input", () => {
            currentPage = 1;
            renderRequests();
        });

    get("restockHistoryStatus")
        .addEventListener("change", () => {
            currentPage = 1;
            renderRequests();
        });

    get("restockHistoryPrev")
        .addEventListener("click", () => {
            currentPage--;
            renderRequests();
        });

    get("restockHistoryNext")
        .addEventListener("click", () => {
            currentPage++;
            renderRequests();
        });

    get("restockHistoryBody")
        .addEventListener("click", event => {

            const button = event.target.closest(
                "[data-restock-id]"
            );

            if (!button || !loaded) return;

            const request = requests.find(r =>
                String(r.restock_request_id) ===
                button.dataset.restockId
            );

            if (request) openDetails(request);
        });

    get("closeRestockHistoryDialog")
        .addEventListener("click", () => {
            if (!cancelling) dialog.close();
        });

    dialog.addEventListener("cancel", event => {
        if (cancelling) event.preventDefault();
    });

    // Cancellation through the protected RPC.

    cancelForm.addEventListener("submit", async event => {

        event.preventDefault();

        if (cancelling || !selectedRequest ||
            !canCancel(selectedRequest)) return;

        const reason = get("restockCancellationReason")
            .value.trim();

        const message = get("restockCancellationFeedback");

        if (!reason || reason.length > 500) {
            message.textContent =
                "Please enter a valid cancellation reason.";
            return;
        }

        if (!confirm(
            "Cancel " +
            selectedRequest.restock_request_number +
            "?"
        )) return;

        cancelling = true;

        const button = get("confirmRestockCancellation");

        button.disabled = true;
        button.textContent = "Cancelling...";

        message.textContent = "";

        try {

            const { data, error } = await supabase.rpc(
                "cancel_inventory_restock_request",
                {
                    p_restock_request_id:
                        selectedRequest.restock_request_id,
                    p_reason: reason
                }
            );

            if (error) throw error;

            if (!data?.success) {
                throw new Error(
                    "Cancellation could not be completed."
                );
            }

            dialog.close();

            alert("Restock request successfully cancelled.");

            await loadRequests();

        } catch (error) {

            message.textContent =
                error.message || "Cancellation failed.";

        } finally {

            cancelling = false;
            button.disabled = false;
            button.textContent = "Confirm Cancellation";
        }
    });

    // Refresh automatically after a new request.

    document.addEventListener(
        "inventory-restock-updated",
        () => {
            currentPage = 1;
            void loadRequests();
        }
    );

    tab.hidden = false;

    await loadRequests();
});
