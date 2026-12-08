// Comprehensive All-India States/UTs & Cities mapping (including major boarding school hubs)
export const INDIA_STATE_CITIES: Record<string, string[]> = {
  'Andhra Pradesh': ['Visakhapatnam', 'Vijayawada', 'Guntur', 'Nellore', 'Kurnool', 'Tirupati', 'Rajahmundry', 'Kakinada', 'Anantapur', 'Kadapa', 'Madanapalle', 'Chittoor', 'Eluru', 'Ongole'],
  'Arunachal Pradesh': ['Itanagar', 'Naharlagun', 'Pasighat', 'Tawang', 'Ziro', 'Bomdila', 'Tezu', 'Roing'],
  'Assam': ['Guwahati', 'Silchar', 'Dibrugarh', 'Jorhat', 'Nagaon', 'Tinsukia', 'Tezpur', 'Bongaigaon', 'Sivasagar', 'Goalpara'],
  'Bihar': ['Patna', 'Gaya', 'Bhagalpur', 'Muzaffarpur', 'Purnia', 'Darbhanga', 'Bihar Sharif', 'Arrah', 'Begusarai', 'Katihar', 'Nalanda', 'Rajgir'],
  'Chandigarh': ['Chandigarh', 'Manimajra'],
  'Chhattisgarh': ['Raipur', 'Bhilai', 'Bilaspur', 'Korba', 'Durg', 'Rajnandgaon', 'Jagdalpur', 'Ambikapur', 'Raigarh'],
  'Delhi': ['New Delhi', 'Delhi', 'Dwarka', 'Rohini', 'Vasant Kunj', 'Saket', 'Chhatarpur', 'Narela'],
  'Goa': ['Panaji', 'Margao', 'Vasco da Gama', 'Mapusa', 'Ponda', 'Porvorim'],
  'Gujarat': ['Ahmedabad', 'Surat', 'Vadodara', 'Rajkot', 'Bhavnagar', 'Jamnagar', 'Junagadh', 'Gandhinagar', 'Anand', 'Navsari', 'Morbi', 'Nadiad', 'Bharuch', 'Vapi', 'Valsad', 'Bhuj', 'Panchmahal'],
  'Haryana': ['Gurgaon', 'Gurugram', 'Faridabad', 'Sonipat', 'Panipat', 'Ambala', 'Karnal', 'Hisar', 'Rohtak', 'Panchkula', 'Yamunanagar', 'Kurukshetra', 'Rewari', 'Bahadurgarh', 'Sohna'],
  'Himachal Pradesh': ['Shimla', 'Dharamshala', 'Solan', 'Kasauli', 'Dalhousie', 'Manali', 'Kullu', 'Mandi', 'Palampur', 'Sanawar', 'Chamba', 'Hamirpur', 'Una', 'Baddi', 'Nahan', 'Bilaspur'],
  'Jammu and Kashmir': ['Srinagar', 'Jammu', 'Anantnag', 'Baramulla', 'Udhampur', 'Kathua', 'Sopore', 'Pahalgam', 'Gulmarg'],
  'Jharkhand': ['Ranchi', 'Jamshedpur', 'Dhanbad', 'Bokaro', 'Deoghar', 'Hazaribagh', 'Giridih', 'Ramgarh', 'Netarhat'],
  'Karnataka': ['Bengaluru', 'Bangalore', 'Mysuru', 'Mysore', 'Mangaluru', 'Mangalore', 'Hubballi', 'Dharwad', 'Belagavi', 'Belgaum', 'Kalaburagi', 'Davangere', 'Ballari', 'Shivamogga', 'Tumakuru', 'Udupi', 'Coorg', 'Madikeri', 'Manipal', 'Kolar', 'Hassan', 'Bidar'],
  'Kerala': ['Thiruvananthapuram', 'Kochi', 'Kozhikode', 'Thrissur', 'Kollam', 'Alappuzha', 'Palakkad', 'Kannur', 'Kottayam', 'Malappuram', 'Munnar', 'Wayanad', 'Ernakulam'],
  'Ladakh': ['Leh', 'Kargil'],
  'Madhya Pradesh': ['Indore', 'Bhopal', 'Gwalior', 'Jabalpur', 'Ujjain', 'Sagar', 'Dewas', 'Satna', 'Ratlam', 'Rewa', 'Singrauli', 'Burhanpur', 'Khandwa', 'Pachmarhi', 'Chhindwara', 'Sehore'],
  'Maharashtra': ['Mumbai', 'Pune', 'Nagpur', 'Thane', 'Navi Mumbai', 'Nashik', 'Panchgani', 'Lonavala', 'Mahabaleshwar', 'Aurangabad', 'Chhatrapati Sambhajinagar', 'Solapur', 'Kolhapur', 'Amravati', 'Sangli', 'Satara', 'Jalgaon', 'Akola', 'Latur', 'Ahmednagar', 'Karjat', 'Alibaug', 'Lavasa'],
  'Manipur': ['Imphal', 'Thoubal', 'Bishnupur', 'Churachandpur', 'Ukhrul'],
  'Meghalaya': ['Shillong', 'Tura', 'Jowai', 'Nongstoin', 'Cherrapunji'],
  'Mizoram': ['Aizawl', 'Lunglei', 'Champhai', 'Serchhip', 'Kolasib'],
  'Nagaland': ['Kohima', 'Dimapur', 'Mokokchung', 'Tuensang', 'Wokha'],
  'Odisha': ['Bhubaneswar', 'Cuttack', 'Rourkela', 'Berhampur', 'Sambalpur', 'Puri', 'Balasore', 'Bhadrak', 'Baripada', 'Jharsuguda'],
  'Puducherry': ['Puducherry', 'Pondicherry', 'Karaikal', 'Mahe', 'Yanam'],
  'Punjab': ['Ludhiana', 'Amritsar', 'Jalandhar', 'Patiala', 'Bathinda', 'Mohali', 'Hoshiarpur', 'Pathankot', 'Moga', 'Firozpur', 'Kapurthala', 'Nabha', 'Sangrur', 'Zirakpur'],
  'Rajasthan': ['Jaipur', 'Jodhpur', 'Udaipur', 'Kota', 'Bikaner', 'Ajmer', 'Bhilwara', 'Alwar', 'Sikar', 'Pali', 'Sri Ganganagar', 'Bharatpur', 'Mount Abu', 'Pilani', 'Neemrana', 'Pushkar', 'Chittorgarh'],
  'Sikkim': ['Gangtok', 'Namchi', 'Gyalshing', 'Mangan', 'Rangpo', 'Pelling'],
  'Tamil Nadu': ['Chennai', 'Coimbatore', 'Madurai', 'Tiruchirappalli', 'Salem', 'Tirunelveli', 'Erode', 'Vellore', 'Thoothukudi', 'Thanjavur', 'Ooty', 'Udhagamandalam', 'Kodaikanal', 'Yercaud', 'Hosur', 'Kanchipuram', 'Coonoor', 'Pollachi', 'Nagercoil'],
  'Telangana': ['Hyderabad', 'Secunderabad', 'Warangal', 'Nizamabad', 'Karimnagar', 'Khammam', 'Ramagundam', 'Mahbubnagar', 'Nalgonda', 'Adilabad', 'Siddipet'],
  'Tripura': ['Agartala', 'Udaipur (Tripura)', 'Dharmanagar', 'Kailashahar', 'Ambassa'],
  'Uttar Pradesh': ['Lucknow', 'Noida', 'Greater Noida', 'Ghaziabad', 'Kanpur', 'Agra', 'Varanasi', 'Prayagraj', 'Allahabad', 'Meerut', 'Bareilly', 'Aligarh', 'Moradabad', 'Saharanpur', 'Gorakhpur', 'Jhansi', 'Mathura', 'Vrindavan', 'Firozabad', 'Ayodhya', 'Muzaffarnagar', 'Bijnor'],
  'Uttarakhand': ['Dehradun', 'Mussoorie', 'Nainital', 'Haridwar', 'Rishikesh', 'Haldwani', 'Roorkee', 'Kashipur', 'Rudrapur', 'Almora', 'Ranikhet', 'Bhimtal', 'Pithoragarh', 'Pauri', 'Srinagar (Uttarakhand)', 'Kotdwar', 'Tehri', 'Selaqui', 'Vikasnagar'],
  'West Bengal': ['Kolkata', 'Darjeeling', 'Siliguri', 'Kalimpong', 'Kurseong', 'Howrah', 'Durgapur', 'Asansol', 'Bardhaman', 'Malda', 'Baharampur', 'Kharagpur', 'Haldia', 'Shantiniketan', 'Kalyani'],
  'Andaman and Nicobar Islands': ['Port Blair', 'Diglipur', 'Car Nicobar'],
  'Dadra and Nagar Haveli and Daman and Diu': ['Daman', 'Diu', 'Silvassa'],
  'Lakshadweep': ['Kavaratti', 'Agatti', 'Minicoy'],
};

export const ALL_INDIA_STATES: string[] = Object.keys(INDIA_STATE_CITIES).sort((a, b) =>
  a.localeCompare(b)
);

export const CITY_TO_STATE_MAP: Record<string, string> = (() => {
  const map: Record<string, string> = {};
  for (const [state, cities] of Object.entries(INDIA_STATE_CITIES)) {
    for (const city of cities) {
      map[city.toLowerCase()] = state;
    }
  }
  return map;
})();

export const ALL_INDIA_CITIES: Array<{ city: string; state: string }> = (() => {
  const list: Array<{ city: string; state: string }> = [];
  const seen = new Set<string>();
  for (const [state, cities] of Object.entries(INDIA_STATE_CITIES)) {
    for (const city of cities) {
      const key = `${city.toLowerCase()}__${state.toLowerCase()}`;
      if (!seen.has(key)) {
        seen.add(key);
        list.push({ city, state });
      }
    }
  }
  return list.sort((a, b) => a.city.localeCompare(b.city));
})();
