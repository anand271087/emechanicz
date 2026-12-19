"""Work out a customer's region (Indian state / UT) from its GST number, else from its address.

A GSTIN's first two digits are the state code. Mirrored in frontend/src/lib/states.ts (`guessRegion`).
"""
import re

GST_STATE = {
    "01": "Jammu and Kashmir", "02": "Himachal Pradesh", "03": "Punjab", "04": "Chandigarh", "05": "Uttarakhand",
    "06": "Haryana", "07": "Delhi", "08": "Rajasthan", "09": "Uttar Pradesh", "10": "Bihar", "11": "Sikkim",
    "12": "Arunachal Pradesh", "13": "Nagaland", "14": "Manipur", "15": "Mizoram", "16": "Tripura", "17": "Meghalaya",
    "18": "Assam", "19": "West Bengal", "20": "Jharkhand", "21": "Odisha", "22": "Chhattisgarh", "23": "Madhya Pradesh",
    "24": "Gujarat", "25": "Dadra and Nagar Haveli and Daman and Diu", "26": "Dadra and Nagar Haveli and Daman and Diu",
    "27": "Maharashtra", "28": "Andhra Pradesh", "29": "Karnataka", "30": "Goa", "31": "Lakshadweep", "32": "Kerala",
    "33": "Tamil Nadu", "34": "Puducherry", "35": "Andaman and Nicobar Islands", "36": "Telangana",
    "37": "Andhra Pradesh", "38": "Ladakh",
}

# Words in an address that settle the state (state names, short forms and big industrial cities).
ADDRESS_WORDS = {
    "karnataka": "Karnataka", "bengaluru": "Karnataka", "bangalore": "Karnataka", "mysuru": "Karnataka",
    "mysore": "Karnataka", "hubli": "Karnataka", "mangalore": "Karnataka", "belgaum": "Karnataka", "hosur": "Tamil Nadu",
    "tamil nadu": "Tamil Nadu", "tamilnadu": "Tamil Nadu", "chennai": "Tamil Nadu", "coimbatore": "Tamil Nadu",
    "madurai": "Tamil Nadu", "trichy": "Tamil Nadu", "sriperumbudur": "Tamil Nadu", "kerala": "Kerala",
    "kochi": "Kerala", "cochin": "Kerala", "trivandrum": "Kerala", "telangana": "Telangana", "hyderabad": "Telangana",
    "secunderabad": "Telangana", "andhra pradesh": "Andhra Pradesh", "visakhapatnam": "Andhra Pradesh",
    "vijayawada": "Andhra Pradesh", "tirupati": "Andhra Pradesh", "sri city": "Andhra Pradesh",
    "maharashtra": "Maharashtra", "mumbai": "Maharashtra", "pune": "Maharashtra", "nashik": "Maharashtra",
    "aurangabad": "Maharashtra", "nagpur": "Maharashtra", "thane": "Maharashtra", "navi mumbai": "Maharashtra",
    "gujarat": "Gujarat", "ahmedabad": "Gujarat", "vadodara": "Gujarat", "surat": "Gujarat", "rajkot": "Gujarat",
    "delhi": "Delhi", "noida": "Uttar Pradesh", "uttar pradesh": "Uttar Pradesh", "lucknow": "Uttar Pradesh",
    "gurgaon": "Haryana", "gurugram": "Haryana", "faridabad": "Haryana", "haryana": "Haryana", "manesar": "Haryana",
    "west bengal": "West Bengal", "kolkata": "West Bengal", "odisha": "Odisha", "bhubaneswar": "Odisha",
    "rajasthan": "Rajasthan", "jaipur": "Rajasthan", "punjab": "Punjab", "chandigarh": "Chandigarh",
    "madhya pradesh": "Madhya Pradesh", "indore": "Madhya Pradesh", "bhopal": "Madhya Pradesh", "goa": "Goa",
    "puducherry": "Puducherry", "pondicherry": "Puducherry", "uttarakhand": "Uttarakhand", "dehradun": "Uttarakhand",
    "himachal pradesh": "Himachal Pradesh", "baddi": "Himachal Pradesh", "assam": "Assam", "guwahati": "Assam",
    "jharkhand": "Jharkhand", "jamshedpur": "Jharkhand", "bihar": "Bihar", "patna": "Bihar",
    "chhattisgarh": "Chhattisgarh", "raipur": "Chhattisgarh",
}


def region_from_gst(gst: str) -> str:
    g = (gst or "").strip().upper()
    if len(g) == 15 and re.fullmatch(r"\d{2}[A-Z0-9]{13}", g):
        return GST_STATE.get(g[:2], "")
    return ""


def region_from_address(address: str) -> str:
    text = " " + re.sub(r"[^a-z]+", " ", (address or "").lower()) + " "
    found = {state for word, state in ADDRESS_WORDS.items() if f" {word} " in text}
    return found.pop() if len(found) == 1 else ""  # two different states named: don't guess


def guess_region(gst: str, address: str) -> str:
    return region_from_gst(gst) or region_from_address(address)
