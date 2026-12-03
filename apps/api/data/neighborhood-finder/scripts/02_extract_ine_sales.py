import csv
import json
from pathlib import Path
from urllib.request import urlopen


RAW_DIR = Path(__file__).resolve().parents[1] / "raw"
SNAPSHOT = RAW_DIR / "ine" / "0014761-data.json"
OUTPUT = RAW_DIR / "market_sale_references.csv"

INDICATOR = "0014761"
PERIOD = "2.º Trimestre de 2026"
SOURCE_URL = (
    "https://www.ine.pt/ine/json_indicador/pindica.jsp"
    f"?op=2&varcd={INDICATOR}&lang=PT"
)

MUNICIPALITIES = {
    "Cascais": "1A01105",
    "Oeiras": "1A01110",
    "Sintra": "1A01111",
    "Amadora": "1A01115",
    "Loures": "1A01107",
}

LISBON_PARISHES = {
    "Parque das Nações": "1A0110662",
    "Avenidas Novas": "1A0110657",
    "Campo de Ourique": "1A0110659",
    "Belém": "1A0110658",
    "Marvila": "1A0110621",
    "Estrela": "1A0110660",
    "Alvalade": "1A0110654",
    "Benfica": "1A0110608",
    "Lumiar": "1A0110618",
    "Arroios": "1A0110656",
}

FIELDS = (
    "name", "ine_geocode", "source_area", "geographic_level",
    "indicator_id", "source_period", "buyer_category", "unit",
    "price_per_sqm", "source_url", "status",
)


def load_observations():
    # Reuse the downloaded response so this run is reproducible.
    # If the file is missing, download and validate it before saving.
    if SNAPSHOT.exists():
        raw = SNAPSHOT.read_bytes()
    else:
        with urlopen(SOURCE_URL, timeout=30) as response:
            raw = response.read()

    payload = json.loads(raw)
    indicator = payload[0]
    if indicator.get("IndicadorCod") != INDICATOR:
        raise ValueError("Unexpected INE indicator")

    observations = indicator.get("Dados", {}).get(PERIOD)
    if not observations:
        raise ValueError(f"No INE observations for {PERIOD}")

    if not SNAPSHOT.exists():
        SNAPSHOT.parent.mkdir(parents=True, exist_ok=True)
        SNAPSHOT.write_bytes(raw)

    return observations


def main():
    observations = load_observations()
    total_by_code = {}

    for observation in observations:
        if observation.get("dim_3") != "T":
            continue

        code = observation["geocod"]
        if code in total_by_code:
            raise ValueError(f"Duplicate Total observation for {code}")
        total_by_code[code] = observation

    with (RAW_DIR / "market_prices.csv").open(
        encoding="utf-8-sig", newline=""
    ) as original:
        zones = [row["name"] for row in csv.DictReader(original)]

    references = []
    for name in zones:
        code = MUNICIPALITIES.get(name) or LISBON_PARISHES.get(name)
        observation = total_by_code.get(code, {})
        price = observation.get("valor")

        status = "geography_pending"
        if code:
            status = "not_published"
            if price not in (None, "", "-"):
                price = int(price)
                if price <= 0:
                    raise ValueError(f"Invalid INE price for {name}: {price}")
                status = "available"

        references.append({
            "name": name,
            "ine_geocode": code or "",
            "source_area": observation.get("geodsg", ""),
            "geographic_level": (
                "municipality" if name in MUNICIPALITIES
                else "freguesia" if name in LISBON_PARISHES
                else ""
            ),
            "indicator_id": INDICATOR,
            "source_period": PERIOD,
            "buyer_category": "Total",
            "unit": "EUR/m²",
            "price_per_sqm": price if status == "available" else "",
            "source_url": SOURCE_URL,
            "status": status,
        })

    with OUTPUT.open("w", encoding="utf-8-sig", newline="") as output:
        writer = csv.DictWriter(output, fieldnames=FIELDS)
        writer.writeheader()
        writer.writerows(references)
    repo_root = RAW_DIR.parents[4]
    web_output = (
        repo_root / "apps" / "web" / "public" / "data"
        / "ine-sale-references.json"
    )
    web_output.parent.mkdir(parents=True, exist_ok=True)
    web_output.write_text(
        json.dumps(references, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    print(web_output)
    available = sum(row["status"] == "available" for row in references)
    print(f"{available}/{len(references)} references available")
    print(OUTPUT)


if __name__ == "__main__":
    main()