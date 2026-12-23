"""Tests ohne Home Assistant: die reine Logik (Regeln, Auswertung, Hinweise, Journal-Zeilen).

Das Paket ``pebs_logs_auswertung`` wird ohne seine ``__init__.py`` geladen (die braucht Home Assistant); so lassen
sich die Module samt ihrer relativen Importe direkt prüfen.
"""

from __future__ import annotations

import sys
import types
from pathlib import Path

HIER = Path(__file__).resolve().parent
PAKET = HIER.parent / "custom_components" / "pebs_logs_auswertung"
sys.path.insert(0, str(HIER))

if "pebs_logs_auswertung" not in sys.modules:
    paket = types.ModuleType("pebs_logs_auswertung")
    paket.__path__ = [str(PAKET)]  # type: ignore[attr-defined]
    sys.modules["pebs_logs_auswertung"] = paket
