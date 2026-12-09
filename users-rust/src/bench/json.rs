use axum::Json;
use serde::Serialize;

#[derive(Serialize)]
struct Item {
    id: u32,
    username: String,
    email: String,
    active: bool,
    tags: [&'static str; 2],
}

#[derive(Serialize)]
pub struct ItemList {
    count: usize,
    items: Vec<Item>,
}

/// GET /users-rust/json builds 1000 objects on every request and serializes
/// them: allocation and JSON encoding.
pub async fn json_items() -> Json<ItemList> {
    let items: Vec<Item> = (1..=1000)
        .map(|i| {
            let username = format!("user_{i}");
            Item {
                id: i,
                email: format!("{username}@example.com"),
                username,
                active: i % 2 == 0,
                tags: ["alpha", "beta"],
            }
        })
        .collect();
    Json(ItemList {
        count: items.len(),
        items,
    })
}
