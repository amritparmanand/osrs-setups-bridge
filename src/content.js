/**
 * OSRS DPS Calc → Inventory Setups Chrome Extension
 * Content script injected into https://tools.runescape.wiki/osrs-dps
 *
 * Reads the current DPS calculator loadout from the browser's IndexedDB
 * (written there by the localforage library the calc uses) and converts it
 * to the JSON format expected by RuneLite's Inventory Setups plugin import.
 */

(function () {
  'use strict';

  // ── IndexedDB constants (localforage defaults) ───────────────────────────
  const IDB_NAME = 'localforage';
  const IDB_STORE = 'keyvaluepairs';
  const STATE_KEY = 'dps-calc-state';

  // ── Equipment slot mapping ────────────────────────────────────────────────
  //
  // RuneLite's WORN (equipment) container has 14 slots (indices 0-13).
  // The DPS calculator uses named keys for each slot.
  // Slots 6, 12, 13 in RuneLite are always empty.
  //
  //  Index │ RuneLite slot
  //  ──────┼─────────────
  //    0   │ HEAD
  //    1   │ CAPE
  //    2   │ AMULET (neck)
  //    3   │ WEAPON
  //    4   │ BODY
  //    5   │ SHIELD
  //    6   │ (unused)
  //    7   │ LEGS
  //    8   │ GLOVES (hands)
  //    9   │ BOOTS (feet)
  //   10   │ RING
  //   11   │ AMMO
  //   12   │ (unused)
  //   13   │ (unused)
  const DPS_SLOT_TO_EQ_INDEX = {
    head: 0,
    cape: 1,
    neck: 2,
    weapon: 3,
    body: 4,
    shield: 5,
    // index 6 intentionally left empty
    legs: 7,
    hands: 8,
    feet: 9,
    ring: 10,
    ammo: 11,
    // indices 12-13 intentionally left empty
  };

  const NUM_INVENTORY_SLOTS = 28;
  const NUM_EQUIPMENT_SLOTS = 14;
  const MAX_SETUP_NAME_LENGTH = 50;

  // ── IndexedDB reader ─────────────────────────────────────────────────────

  /**
   * Opens the localforage IndexedDB and reads the saved DPS calc state object.
   * Returns a Promise that resolves to the raw state (already a JS object,
   * not a JSON string, because localforage stores it serialised internally).
   */
  function readDpsCalcState() {
    return new Promise((resolve, reject) => {
      const openReq = indexedDB.open(IDB_NAME);

      openReq.onerror = () =>
        reject(new Error(
          'Could not open the DPS calculator database. ' +
          'Make sure you are on the OSRS Wiki DPS Calculator page.'
        ));

      openReq.onsuccess = (evt) => {
        const db = evt.target.result;

        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.close();
          reject(new Error(
            'DPS calculator storage not found. ' +
            'Try making a change in the calculator first.'
          ));
          return;
        }

        const tx = db.transaction(IDB_STORE, 'readonly');
        const store = tx.objectStore(IDB_STORE);
        const getReq = store.get(STATE_KEY);

        getReq.onerror = () => {
          db.close();
          reject(new Error('Failed to read DPS calculator state from storage.'));
        };

        getReq.onsuccess = (getEvt) => {
          db.close();
          const state = getEvt.target.result;
          if (!state) {
            reject(new Error(
              'No saved state found. ' +
              'Use the DPS calculator first, then try again.'
            ));
          } else {
            resolve(state);
          }
        };
      };
    });
  }

  // ── Conversion ────────────────────────────────────────────────────────────

  /**
   * Converts a single EquipmentPiece (or null) to an
   * InventorySetupItemSerializable object, or null for empty slots.
   *
   * The serialised format for an item is:
   *   { id: number, q?: number, f?: boolean, sc?: string }
   * where absent fields default to: q=1, f=false, sc=None.
   */
  function convertEquipmentPiece(piece) {
    if (!piece || typeof piece.id !== 'number' || piece.id < 0) {
      return null; // null = dummy/empty slot in inventory setups
    }
    return { id: piece.id };
  }

  /**
   * Converts a DPS calculator loadout to the InventorySetupPortable JSON
   * structure that RuneLite's Inventory Setups plugin can import.
   *
   * @param {object} dpsState  – The full state object read from localforage.
   * @param {number} [loadoutIndex]  – Which loadout to convert; defaults to
   *                                   the currently-selected loadout.
   * @returns {object} Ready-to-serialise InventorySetupPortable object.
   */
  function convertToInventorySetup(dpsState, loadoutIndex) {
    const idx = loadoutIndex !== undefined
      ? loadoutIndex
      : (dpsState.selectedLoadout ?? 0);

    const loadouts = dpsState.loadouts;
    if (!Array.isArray(loadouts) || !loadouts[idx]) {
      throw new Error(`Loadout ${idx + 1} not found in the saved state.`);
    }

    const loadout = loadouts[idx];
    const equipment = loadout.equipment ?? {};

    // Build the 14-slot equipment array.
    // Indices not present in DPS_SLOT_TO_EQ_INDEX remain null (empty).
    const eq = Array.from({ length: NUM_EQUIPMENT_SLOTS }, () => null);
    for (const [slotName, slotIdx] of Object.entries(DPS_SLOT_TO_EQ_INDEX)) {
      eq[slotIdx] = convertEquipmentPiece(equipment[slotName]);
    }

    // Inventory is left empty (28 null slots).
    // When importing, the user can fill the inventory from their in-game bank.
    const inv = Array.from({ length: NUM_INVENTORY_SLOTS }, () => null);

    const rawName = loadout.name || `Loadout ${idx + 1}`;
    const name = rawName.substring(0, MAX_SETUP_NAME_LENGTH);

    // InventorySetupSerializable fields:
    //   inv, eq        – required, arrays of items (null = empty slot)
    //   rp, bp, qv     – rune pouch / bolt pouch / quiver (null = not present)
    //   afi            – additional filtered items (null = empty)
    //   name           – required
    //   notes          – optional
    //   hc             – highlight colour (Java Color serialised as {value, falpha})
    //   hd             – highlight difference enabled
    //   dc             – display (label) colour
    //   fb             – filter bank on load
    //   uh             – unordered highlighting
    //   sb             – spell book (0=standard,1=ancient,2=lunar,3=arceuus,4=none)
    //   fv             – favourite
    //   iId            – icon override item ID
    const setup = {
      inv,
      eq,
      rp: null,
      bp: null,
      qv: null,
      afi: null,
      name,
      notes: null,
      hc: { value: -16711936, falpha: 0.0 }, // Green (#00FF00) – plugin default highlight
      hd: null,
      dc: null,
      fb: null,
      uh: null,
      sb: null,
      fv: null,
      iId: null,
    };

    // InventorySetupPortable wraps the setup with an optional layout array.
    // An empty layout makes the plugin auto-generate a bank tag layout on import.
    return {
      setup,
      layout: [],
    };
  }

  // ── UI ────────────────────────────────────────────────────────────────────

  const PANEL_ID = 'osrs-inv-setups-exporter';

  function createPanel() {
    if (document.getElementById(PANEL_ID)) return; // already injected

    const panel = document.createElement('div');
    panel.id = PANEL_ID;
    panel.style.cssText = [
      'position: fixed',
      'bottom: 16px',
      'right: 16px',
      'z-index: 2147483647',
      'background: #1a1a2e',
      'border: 1px solid #c8aa6e',
      'border-radius: 8px',
      'padding: 12px 14px',
      'color: #e0d5c1',
      'font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
      'font-size: 13px',
      'line-height: 1.4',
      'box-shadow: 0 4px 16px rgba(0,0,0,0.6)',
      'min-width: 220px',
      'max-width: 300px',
    ].join(';');

    // Title bar
    const titleRow = document.createElement('div');
    titleRow.style.cssText = [
      'display: flex',
      'justify-content: space-between',
      'align-items: center',
      'margin-bottom: 10px',
    ].join(';');

    const title = document.createElement('span');
    title.textContent = '📦 Inventory Setups Export';
    title.style.cssText = 'font-weight: 700; font-size: 12px; color: #c8aa6e;';

    const closeBtn = document.createElement('button');
    closeBtn.textContent = '✕';
    closeBtn.title = 'Close panel';
    closeBtn.style.cssText = [
      'background: none',
      'border: none',
      'color: #888',
      'cursor: pointer',
      'font-size: 14px',
      'padding: 0 0 0 8px',
      'line-height: 1',
    ].join(';');
    closeBtn.addEventListener('click', () => panel.remove());

    titleRow.appendChild(title);
    titleRow.appendChild(closeBtn);
    panel.appendChild(titleRow);

    // Export button
    const exportBtn = document.createElement('button');
    exportBtn.textContent = 'Copy loadout to clipboard';
    exportBtn.style.cssText = [
      'display: block',
      'width: 100%',
      'background: #2d6a4f',
      'color: #fff',
      'border: 1px solid #52b788',
      'border-radius: 5px',
      'padding: 8px 10px',
      'cursor: pointer',
      'font-size: 13px',
      'font-weight: 600',
      'margin-bottom: 8px',
      'transition: background 0.15s',
    ].join(';');
    exportBtn.addEventListener('mouseenter', () => { exportBtn.style.background = '#1b4332'; });
    exportBtn.addEventListener('mouseleave', () => { exportBtn.style.background = '#2d6a4f'; });
    panel.appendChild(exportBtn);

    // Status / hint text
    const status = document.createElement('div');
    status.style.cssText = [
      'font-size: 11px',
      'color: #999',
      'min-height: 16px',
      'text-align: center',
      'word-break: break-word',
    ].join(';');
    status.textContent = "Then paste into RuneLite's Inventory Setups import dialog.";
    panel.appendChild(status);

    document.body.appendChild(panel);

    // ── Export click handler ─────────────────────────────────────────────

    exportBtn.addEventListener('click', async () => {
      exportBtn.disabled = true;
      status.style.color = '#aaa';
      status.textContent = 'Reading DPS calc state…';

      try {
        const state = await readDpsCalcState();
        const portable = convertToInventorySetup(state);
        const json = JSON.stringify(portable);

        await navigator.clipboard.writeText(json);

        status.style.color = '#52b788';
        status.textContent = '✓ Copied! Paste into Inventory Setups → Import Setup.';
      } catch (err) {
        console.error('[OSRS Inv Setups Exporter]', err);
        status.style.color = '#e63946';
        status.textContent = err.message || 'Export failed. See console for details.';
      } finally {
        exportBtn.disabled = false;
      }
    });
  }

  // ── Inject panel once the page is ready ──────────────────────────────────

  // The DPS calculator is a Next.js SPA. We wait for the body to exist
  // (guaranteed by run_at: document_idle) and then inject.
  if (document.body) {
    createPanel();
  } else {
    document.addEventListener('DOMContentLoaded', createPanel);
  }
})();
