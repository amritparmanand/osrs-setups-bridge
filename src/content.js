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
  //    8   │ HAIR (unused for this extension)
  //    9   │ GLOVES (hands)
  //   10   │ BOOTS (feet)
  //   11   │ JAW (unused)
  //   12   │ RING
  //   13   │ AMMO
  const DPS_SLOT_TO_EQ_INDEX = {
    head: 0,
    cape: 1,
    neck: 2,
    weapon: 3,
    body: 4,
    shield: 5,
    // index 6 intentionally left empty
    legs: 7,
    hands: 9,
    feet: 10,
    ring: 12,
    ammo: 13,
    // indices 12-13 intentionally left empty
  };

  const NUM_INVENTORY_SLOTS = 28;
  const NUM_EQUIPMENT_SLOTS = 14;
  const MAX_SETUP_NAME_LENGTH = 50;

  // Reverse mapping: RuneLite eq[] index → DPS calc slot name
  const EQ_INDEX_TO_DPS_SLOT = Object.fromEntries(
    Object.entries(DPS_SLOT_TO_EQ_INDEX).map(([slot, idx]) => [idx, slot])
  );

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

  // ── IndexedDB writer ─────────────────────────────────────────────────────

  /**
   * Writes an updated DPS calc state object back to localforage IndexedDB.
   * The page must be reloaded afterwards for the calc to pick up the changes.
   */
  function writeDpsCalcState(state) {
    return new Promise((resolve, reject) => {
      const openReq = indexedDB.open(IDB_NAME);

      openReq.onerror = () =>
        reject(new Error('Could not open the DPS calculator database.'));

      openReq.onsuccess = (evt) => {
        const db = evt.target.result;
        const tx = db.transaction(IDB_STORE, 'readwrite');
        const store = tx.objectStore(IDB_STORE);
        const putReq = store.put(state, STATE_KEY);

        putReq.onerror = () => {
          db.close();
          reject(new Error('Failed to write state to DPS calculator database.'));
        };
        putReq.onsuccess = () => {
          db.close();
          resolve();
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
   * Scrapes the rendered DPS stat values from the results table for the given
   * loadout column. Returns a formatted notes string, or null if no stats are
   * visible yet (e.g. spinner still showing, or no monster selected).
   *
   * @param {number} loadoutIndex – 0-based loadout column index.
   * @returns {string|null}
   */
  function scrapeDpsStats(loadoutIndex) {
    // Row labels as rendered by PlayerVsNPCResultsTable → mapped to short labels.
    const wantedRows = {
      'Max hit':  'Max hit',
      'DPS':      'DPS',
      'Accuracy': 'Accuracy',
      'Avg. TTK': 'TTK',
    };

    const results = {};

    // Each stat is rendered as a <tr> whose first <th> is the label and whose
    // subsequent <th> cells are per-loadout values (column = loadoutIndex + 1).
    for (const row of document.querySelectorAll('tbody tr')) {
      const cells = row.querySelectorAll('th');
      if (cells.length < 2) continue;

      const label = cells[0].textContent.trim();
      if (!wantedRows[label] || results[label]) continue; // skip unknown / already captured

      const valueCell = cells[loadoutIndex + 1];
      if (!valueCell) continue;

      const text = valueCell.textContent.trim();
      // Skip spinner output or placeholder dashes
      if (!text || text === '---' || text === '-----' || text.includes('\u2022')) continue;

      results[label] = text;
    }

    if (Object.keys(results).length === 0) return null;

    // Try to grab the monster name from the page heading.
    const monsterEl = document.querySelector('[data-testid="npc-name"], .npc-name, h2.monster-name');
    const monsterName = monsterEl ? monsterEl.textContent.trim() : null;

    const statLine = Object.entries(wantedRows)
      .filter(([label]) => results[label])
      .map(([label, short]) => `${short}: ${results[label]}`)
      .join(' | ');

    return monsterName ? `vs ${monsterName} — ${statLine}` : statLine;
  }

  /**
   * Converts a DPS calculator loadout to the InventorySetupPortable JSON
   * structure that RuneLite's Inventory Setups plugin can import.
   *
   * @param {object} dpsState  – The full state object read from localforage.
   * @param {number} [loadoutIndex]  – Which loadout to convert; defaults to
   *                                   the currently-selected loadout.
   * @param {string|null} [notes]  – Optional notes string (e.g. scraped DPS stats).
   * @returns {object} Ready-to-serialise InventorySetupPortable object.
   */
  function convertToInventorySetup(dpsState, loadoutIndex, notes = null) {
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
      notes,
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

  /**
   * Applies an InventorySetupPortable object to the active DPS calc loadout.
   *
   * Because the DPS calc stores full item objects (with stats) rather than
   * bare IDs, we first build a cache of every item the user has previously
   * equipped across all loadouts. Items already in the cache get their full
   * object restored; items never seen before are left null and reported back
   * so the user knows which slots need to be set manually.
   *
   * @param {object} portable      – Parsed InventorySetupPortable JSON.
   * @param {object} currentState  – The full DPS calc state from IndexedDB.
   * @returns {{ state: object, missedSlots: string[] }}
   */
  function applyInventorySetupToState(portable, currentState) {
    const eq = (portable.setup && portable.setup.eq) || [];
    const loadoutIdx = currentState.selectedLoadout ?? 0;
    const loadout = currentState.loadouts[loadoutIdx];

    if (!loadout) {
      throw new Error(`Loadout ${loadoutIdx + 1} not found in DPS calc state.`);
    }

    // Clear all equipment slots, then fill from the Inventory Setup.
    // Write bare { id } objects and let the DPS calc hydrate stats on load.
    const newEquipment = Object.fromEntries(
      Object.keys(DPS_SLOT_TO_EQ_INDEX).map(slot => [slot, null])
    );

    for (let i = 0; i < eq.length; i++) {
      const item = eq[i];
      if (!item || typeof item.id !== 'number' || item.id < 0) continue;

      const slotName = EQ_INDEX_TO_DPS_SLOT[i];
      if (!slotName) continue; // unused RuneLite slot (6, 12, 13)

      newEquipment[slotName] = { id: item.id };
    }

    const updatedState = {
      ...currentState,
      loadouts: currentState.loadouts.map((l, i) =>
        i === loadoutIdx ? { ...l, equipment: newEquipment } : l
      ),
    };

    return updatedState;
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

    // (Preview JSON removed in production mode)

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

    // Divider
    const divider = document.createElement('div');
    divider.style.cssText = 'border-top: 1px solid #333; margin: 10px 0;';
    panel.appendChild(divider);

    // Import section (visible by default)
    const importSection = document.createElement('div');
    importSection.style.cssText = 'display: block; margin-top: 8px;';

    const importTextarea = document.createElement('textarea');
    importTextarea.placeholder = 'Paste Inventory Setup JSON here…';
    importTextarea.style.cssText = [
      'width: 100%',
      'height: 70px',
      'box-sizing: border-box',
      'background: #0d0d1a',
      'border: 1px solid #444',
      'border-radius: 4px',
      'color: #e0d5c1',
      'font-size: 10px',
      'padding: 6px',
      'resize: vertical',
      'font-family: monospace',
    ].join(';');
    importSection.appendChild(importTextarea);

    // Buttons container — import to active and import to new
    const importButtons = document.createElement('div');
    importButtons.style.cssText = 'display:flex; gap:8px;';

    const importBtn = document.createElement('button');
    importBtn.textContent = 'Import to active loadout';
    importBtn.style.cssText = [
      'flex: 1',
      'background: #1d3461',
      'color: #fff',
      'border: 1px solid #4a7fc1',
      'border-radius: 5px',
      'padding: 7px 10px',
      'cursor: pointer',
      'font-size: 12px',
      'font-weight: 600',
      'margin-top: 6px',
    ].join(';');
    importButtons.appendChild(importBtn);

    const importNewBtn = document.createElement('button');
    importNewBtn.textContent = 'Import to new loadout';
    importNewBtn.title = 'Create a new loadout and import into it';
    importNewBtn.style.cssText = [
      'flex: 1',
      'background: #2b3a0f',
      'color: #fff',
      'border: 1px solid #5a7f2b',
      'border-radius: 5px',
      'padding: 7px 10px',
      'cursor: pointer',
      'font-size: 12px',
      'font-weight: 600',
      'margin-top: 6px',
    ].join(';');
    importButtons.appendChild(importNewBtn);

    importSection.appendChild(importButtons);

    const importStatus = document.createElement('div');
    importStatus.style.cssText = [
      'font-size: 11px',
      'color: #999',
      'min-height: 16px',
      'margin-top: 6px',
      'text-align: center',
      'word-break: break-word',
    ].join(';');
    importSection.appendChild(importStatus);

    panel.appendChild(importSection);

    document.body.appendChild(panel);

    // Import section is visible by default (no toggle)

    // ── Import click handler ─────────────────────────────────────────────

    importBtn.addEventListener('click', async () => {
      const raw = importTextarea.value.trim();
      if (!raw) {
        importStatus.style.color = '#e63946';
        importStatus.textContent = 'Paste an Inventory Setup JSON first.';
        return;
      }

      let portable;
      try {
        portable = JSON.parse(raw);
      } catch {
        importStatus.style.color = '#e63946';
        importStatus.textContent = 'Invalid JSON — check your paste.';
        return;
      }

      if (!portable.setup || !Array.isArray(portable.setup.eq)) {
        importStatus.style.color = '#e63946';
        importStatus.textContent = 'Not a valid Inventory Setup export.';
        return;
      }

      importBtn.disabled = true;
      importStatus.style.color = '#aaa';
      importStatus.textContent = 'Reading DPS calc state…';

      try {
        const currentState = await readDpsCalcState();
        const newState = applyInventorySetupToState(portable, currentState);
        await writeDpsCalcState(newState);

        importStatus.style.color = '#52b788';
        importStatus.textContent = '✓ Done — reloading…';
        setTimeout(() => location.reload(), 800);
      } catch (err) {
        console.error('[OSRS Inv Setups Importer]', err);
        importStatus.style.color = '#e63946';
        importStatus.textContent = err.message || 'Import failed. See console for details.';
      } finally {
        importBtn.disabled = false;
      }
    });

    // Import to new loadout: create a new loadout entry and apply the portable setup
    importNewBtn.addEventListener('click', async () => {
      const raw = importTextarea.value.trim();
      if (!raw) {
        importStatus.style.color = '#e63946';
        importStatus.textContent = 'Paste an Inventory Setup JSON first.';
        return;
      }

      let portable;
      try {
        portable = JSON.parse(raw);
      } catch {
        importStatus.style.color = '#e63946';
        importStatus.textContent = 'Invalid JSON — check your paste.';
        return;
      }

      if (!portable.setup || !Array.isArray(portable.setup.eq)) {
        importStatus.style.color = '#e63946';
        importStatus.textContent = 'Not a valid Inventory Setup export.';
        return;
      }

      importNewBtn.disabled = true;
      importStatus.style.color = '#aaa';
      importStatus.textContent = 'Reading DPS calc state…';

      try {
        const currentState = await readDpsCalcState();

        // create a new loadout slot with a default name and empty equipment
        const newLoadout = { name: portable.setup.name || `Imported`, equipment: {} };
        const updatedState = {
          ...currentState,
          loadouts: [...(currentState.loadouts || []), newLoadout],
          selectedLoadout: (currentState.loadouts ? currentState.loadouts.length : 0),
        };

        // Apply the portable into the new loadout index
        const applied = applyInventorySetupToState(portable, updatedState);
        await writeDpsCalcState(applied);

        importStatus.style.color = '#52b788';
        importStatus.textContent = '✓ Imported into new loadout — reloading…';
        setTimeout(() => location.reload(), 800);
      } catch (err) {
        console.error('[OSRS Inv Setups Importer]', err);
        importStatus.style.color = '#e63946';
        importStatus.textContent = err.message || 'Import failed. See console for details.';
      } finally {
        importNewBtn.disabled = false;
      }
    });

    // ── Export click handler ─────────────────────────────────────────────

    exportBtn.addEventListener('click', async () => {
      exportBtn.disabled = true;
      status.style.color = '#aaa';
      status.textContent = 'Reading DPS calc state…';

      try {
        const state = await readDpsCalcState();
        const loadoutIdx = state.selectedLoadout ?? 0;
        const notes = scrapeDpsStats(loadoutIdx);
        const portable = convertToInventorySetup(state, undefined, notes);
        // Debug: log the eq array alongside RuneLite eq index -> DPS slot mapping
        try {
          const eq = (portable.setup && portable.setup.eq) || [];
          const pretty = eq.map((item, i) => ({
            index: i,
            slot: EQ_INDEX_TO_DPS_SLOT[i] || null,
            item
          }));
          console.debug('[OSRS Inv Setups Exporter] exported eq mapping:', pretty);
        } catch (err) {
          console.debug('[OSRS Inv Setups Exporter] failed to pretty-print eq mapping', err);
        }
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
