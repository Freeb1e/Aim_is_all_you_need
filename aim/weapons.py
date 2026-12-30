"""Normalize the different event and inventory names without guessing trajectories."""

WEAPONS = {
    1: ("deagle", "Desert Eagle"),
    2: ("elite", "Dual Berettas"),
    3: ("fiveseven", "Five-SeveN"),
    4: ("glock", "Glock-18"),
    7: ("ak47", "AK-47"),
    8: ("aug", "AUG"),
    9: ("awp", "AWP"),
    10: ("famas", "FAMAS"),
    11: ("g3sg1", "G3SG1"),
    13: ("galilar", "Galil AR"),
    14: ("m249", "M249"),
    16: ("m4a1", "M4A4"),
    17: ("mac10", "MAC-10"),
    19: ("p90", "P90"),
    23: ("mp5sd", "MP5-SD"),
    24: ("ump45", "UMP-45"),
    25: ("xm1014", "XM1014"),
    26: ("bizon", "PP-Bizon"),
    27: ("mag7", "MAG-7"),
    28: ("negev", "Negev"),
    29: ("sawedoff", "Sawed-Off"),
    30: ("tec9", "Tec-9"),
    32: ("hkp2000", "P2000"),
    33: ("mp7", "MP7"),
    34: ("mp9", "MP9"),
    35: ("nova", "Nova"),
    36: ("p250", "P250"),
    38: ("scar20", "SCAR-20"),
    39: ("sg556", "SG 553"),
    40: ("ssg08", "SSG 08"),
    60: ("m4a1_silencer", "M4A1-S"),
    61: ("usp_silencer", "USP-S"),
    63: ("cz75a", "CZ75-Auto"),
    64: ("revolver", "R8 Revolver"),
}
GUNS = {n for _, n in WEAPONS.values()}
BY_NAME = {key: label for key, label in WEAPONS.values()}
BY_NAME.update({name.lower(): name for name in GUNS})
SHOTGUNS = {"XM1014", "MAG-7", "Sawed-Off", "Nova"}
# Initial grouping priors in seconds, not a model of weapon ballistics.
CYCLES = {
    "AK-47": 0.10,
    "M4A1-S": 0.10,
    "M4A4": 0.09,
    "FAMAS": 0.09,
    "Galil AR": 0.09,
    "AUG": 0.09,
    "SG 553": 0.11,
    "P90": 0.07,
    "MP9": 0.07,
    "MAC-10": 0.075,
    "MP7": 0.08,
    "Negev": 0.075,
    "M249": 0.08,
    "MP5-SD": 0.085,
    "UMP-45": 0.09,
    "PP-Bizon": 0.08,
    "CZ75-Auto": 0.10,
    "Glock-18": 0.15,
    "USP-S": 0.17,
    "P250": 0.15,
    "Tec-9": 0.13,
    "P2000": 0.17,
    "Five-SeveN": 0.15,
    "Desert Eagle": 0.23,
}


def weapon(raw):
    return BY_NAME.get(str(raw).lower().removeprefix("weapon_"))


def compatible(a, b):
    # player_hurt sometimes calls M4A1-S "m4a1".
    return a == b or {a, b} == {"M4A4", "M4A1-S"} or {a, b} == {"P2000", "USP-S"}
