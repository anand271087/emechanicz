from app.services.amount_words import amount_in_words
from app.services.formatting import money


def test_inr_words_unchanged():
    assert amount_in_words(2138000) == "Twenty One Lakh Thirty Eight Thousand Only"
    assert amount_in_words(2138000, "INR") == "Twenty One Lakh Thirty Eight Thousand Only"


def test_usd_words_use_thousand_and_million():
    assert amount_in_words(18090, "USD") == "Eighteen Thousand Ninety Only"
    assert amount_in_words(1250000, "USD") == "One Million Two Hundred Fifty Thousand Only"
    assert amount_in_words(100000, "USD") == "One Hundred Thousand Only"


def test_usd_words_include_cents():
    assert amount_in_words(9045.5, "USD") == "Nine Thousand Forty Five and Fifty Cents Only"
    assert amount_in_words(0.99, "USD") == "Zero and Ninety Nine Cents Only"


def test_money_grouping_per_currency():
    assert money(2138000, "INR") == "21,38,000.00"
    assert money(2138000, "USD") == "2,138,000.00"
    assert money(None, "USD") == ""


def test_amount_words_endpoint_takes_currency():
    from tests.fakes import make_client
    c, _ = make_client()
    assert c.get("/api/v1/quotes/amount-words?amount=18090&currency=USD").json() == {"words": "Eighteen Thousand Ninety Only"}
    assert c.get("/api/v1/quotes/amount-words?amount=100000").json() == {"words": "One Lakh Only"}
    assert c.get("/api/v1/quotes/amount-words?amount=100000&currency=USD").json() == {"words": "One Hundred Thousand Only"}
