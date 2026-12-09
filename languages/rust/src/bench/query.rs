/// Returns the first value of `key` in a raw query string, if present
/// (`n` alone counts as an empty value). Values are not percent-decoded.
pub fn param<'a>(query: Option<&'a str>, key: &str) -> Option<&'a str> {
    query
        .unwrap_or("")
        .split('&')
        .find_map(|pair| match pair.split_once('=') {
            Some((k, v)) if k == key => Some(v),
            None if pair == key => Some(""),
            _ => None,
        })
}
