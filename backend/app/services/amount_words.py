from decimal import ROUND_HALF_UP, Decimal

_ONES = [
    "", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine",
    "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen",
    "Seventeen", "Eighteen", "Nineteen",
]
_TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"]


def _below_hundred(n: int) -> list[str]:
    if n < 20:
        return [_ONES[n]] if n else []
    return [_TENS[n // 10]] + ([_ONES[n % 10]] if n % 10 else [])


def _below_thousand(n: int) -> list[str]:
    words = [_ONES[n // 100], "Hundred"] if n >= 100 else []
    return words + _below_hundred(n % 100)


def _indian_words(n: int) -> list[str]:
    if n >= 10_000_000:
        return _indian_words(n // 10_000_000) + ["Crore"] + _indian_words(n % 10_000_000)
    words = []
    for divisor, label in ((100_000, "Lakh"), (1_000, "Thousand")):
        if n >= divisor:
            words += _below_hundred(n // divisor) + [label]
            n %= divisor
    return words + _below_thousand(n)


def _international_words(n: int) -> list[str]:
    words = []
    for size, label in ((1_000_000_000, "Billion"), (1_000_000, "Million"), (1_000, "Thousand")):
        if n >= size:
            words += _below_thousand(n // size) + [label]
            n %= size
    return words + _below_thousand(n)


def amount_in_words(amount, currency: str = "INR") -> str:
    """Amount in words: Indian numbering (lakh/crore) for INR, whole rupees;
    international numbering (thousand/million) for USD, with cents."""
    value = Decimal(str(amount))
    if currency == "USD":
        cents_total = int((value * 100).quantize(Decimal("1"), rounding=ROUND_HALF_UP))
        dollars, cents = divmod(cents_total, 100)
        words = _international_words(dollars) if dollars else ["Zero"]
        if cents:
            words += ["and"] + _below_hundred(cents) + ["Cents"]
        return " ".join(words) + " Only"
    n = int(value.quantize(Decimal("1"), rounding=ROUND_HALF_UP))
    words = _indian_words(n) if n else ["Zero"]
    return " ".join(words) + " Only"
