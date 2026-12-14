const MAX_CUPS: u32 = 100;

#[no_mangle]
pub extern "C" fn cart_capacity() -> u32 {
    MAX_CUPS
}

#[no_mangle]
pub extern "C" fn add_line(subtotal: i32, price: i32, sweetness: i32) -> i32 {
    if subtotal < 0 || price < 0 || !(0..=3).contains(&sweetness) {
        return -1;
    }

    subtotal.checked_add(price).unwrap_or(-1)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sums_integer_satang() {
        assert_eq!(add_line(add_line(0, 4550, 0), 4000, 2), 8550);
    }

    #[test]
    fn rejects_invalid_and_overflowing_values() {
        assert_eq!(add_line(0, -1, 0), -1);
        assert_eq!(add_line(0, 100, 4), -1);
        assert_eq!(add_line(i32::MAX, 1, 0), -1);
    }
}
